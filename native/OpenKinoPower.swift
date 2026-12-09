import Foundation
import Darwin

// One authorized session, no daemon installation and no privileged command server.
// The main PID and lease both have to remain alive. Display/brightness belong to macOS.
struct Receipt: Codable {
    let state: String
    let previouslyEnabled: Bool
    let error: String?
}

func pmset(_ arguments: [String]) throws -> String {
    let process = Process()
    let output = Pipe()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
    process.arguments = arguments
    process.standardOutput = output
    process.standardError = output
    try process.run()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    let text = String(decoding: data, as: UTF8.self)
    if process.terminationStatus != 0 {
        throw NSError(domain: "OpenKinoPower", code: Int(process.terminationStatus), userInfo: [NSLocalizedDescriptionKey: text])
    }
    return text
}

func sleepDisabled() throws -> Bool {
    let output = try pmset(["-g"])
    let regex = try NSRegularExpression(pattern: "(?m)^\\s*SleepDisabled\\s+([01])\\s*$")
    guard let match = regex.firstMatch(in: output, range: NSRange(output.startIndex..., in: output)),
          let range = Range(match.range(at: 1), in: output) else {
        throw NSError(domain: "OpenKinoPower", code: 1, userInfo: [NSLocalizedDescriptionKey: "pmset did not return SleepDisabled: \(output)"])
    }
    return output[range] == "1"
}

func setSleepDisabled(_ enabled: Bool) throws {
    _ = try pmset(["-a", "disablesleep", enabled ? "1" : "0"])
    if try sleepDisabled() != enabled {
        throw NSError(domain: "OpenKinoPower", code: 1, userInfo: [NSLocalizedDescriptionKey: "SleepDisabled readback does not match the requested value"])
    }
}

guard CommandLine.arguments.count == 4, let parent = Int32(CommandLine.arguments[1]), parent > 1 else {
    fatalError("Usage: openkino-power <main-pid> <lease-path> <receipt-path>")
}
let lease = CommandLine.arguments[2]
let receiptURL = URL(fileURLWithPath: CommandLine.arguments[3])
var previouslyEnabled = false
var changed = false
var leaseOwner = stat()
guard lstat(lease, &leaseOwner) == 0, leaseOwner.st_uid != 0 else { fatalError("Expected a user-owned session lease") }

func receipt(_ state: String, error: String? = nil) throws {
    // Receipts are user data. Never write into a user-controlled directory as root.
    guard setegid(leaseOwner.st_gid) == 0, seteuid(leaseOwner.st_uid) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno)!) }
    defer {
        precondition(seteuid(0) == 0)
        precondition(setegid(0) == 0)
    }
    try JSONEncoder().encode(Receipt(state: state, previouslyEnabled: previouslyEnabled, error: error)).write(to: receiptURL, options: .atomic)
}

func stop() {
    do {
        if changed { try setSleepDisabled(false) }
        try receipt("stopped")
        exit(0)
    } catch {
        // Process / OS boundary: preserve the original failure in the readback receipt.
        try! receipt("failed", error: error.localizedDescription)
        exit(1)
    }
}

do {
    guard geteuid() == 0 else { throw POSIXError(.EPERM) }
    guard kill(parent, 0) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno)!) }
    let parentExit = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .main)
    parentExit.setEventHandler { stop() }
    parentExit.resume()
    let leaseCheck = DispatchSource.makeTimerSource(queue: .main)
    leaseCheck.schedule(deadline: .now(), repeating: .milliseconds(250))
    leaseCheck.setEventHandler {
        if !FileManager.default.fileExists(atPath: lease) { stop() }
    }
    leaseCheck.resume()
    previouslyEnabled = try sleepDisabled()
    if !previouslyEnabled {
        // Mark before invoking the external process so a failed readback still restores.
        changed = true
        try setSleepDisabled(true)
    }
    try receipt("active")
    withExtendedLifetime((parentExit, leaseCheck)) { dispatchMain() }
} catch {
    let original = error
    if changed { try setSleepDisabled(false) }
    try receipt("failed", error: original.localizedDescription)
    exit(1)
}
