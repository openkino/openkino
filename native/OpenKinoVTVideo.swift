// Experimental VideoToolbox interpolation. Raw NV12 files are private temporary intermediates.
import Foundation
import VideoToolbox
import CoreVideo
import CoreMedia

func emit(_ value: [String: Any]) { let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]); print(String(data: data, encoding: .utf8)!) }
func buffer(_ width: Int, _ height: Int, _ attributes: [String: Any]) throws -> CVPixelBuffer {
    var attrs = attributes
    attrs[kCVPixelBufferIOSurfacePropertiesKey as String] = [:] as [String: Any]
    var result: CVPixelBuffer?
    let status = CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, attrs as CFDictionary, &result)
    guard status == kCVReturnSuccess, let value = result else { throw NSError(domain: "pixelBuffer", code: Int(status)) }
    return value
}
func save(_ pixel: CVPixelBuffer, _ file: FileHandle) throws {
    CVPixelBufferLockBaseAddress(pixel, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixel, .readOnly) }
    for plane in 0..<2 {
        let height = CVPixelBufferGetHeightOfPlane(pixel, plane), stride = CVPixelBufferGetBytesPerRowOfPlane(pixel, plane)
        let base = CVPixelBufferGetBaseAddressOfPlane(pixel, plane)!
        for row in 0..<height { try file.write(contentsOf: Data(bytes: base.advanced(by: row * stride), count: CVPixelBufferGetWidth(pixel))) }
    }
}
@available(macOS 26.0, *)
func interpolate(_ args: [String]) throws {
    guard args.count == 6, let width = Int(args[2]), let height = Int(args[3]), let numerator = Int32(args[4]), let denominator = Int64(args[5]), width > 0, height > 0, width <= 1920, height <= 1080, width % 2 == 0, height % 2 == 0, numerator > 0, denominator > 0 else { throw NSError(domain: "invalid-arguments", code: 1) }
    guard VTFrameRateConversionConfiguration.isSupported, let configuration = VTFrameRateConversionConfiguration(frameWidth: width, frameHeight: height, usePrecomputedFlow: false, qualityPrioritization: .normal, revision: .revision1) else { throw NSError(domain: "unsupported-device", code: 1) }
    let processor = VTFrameProcessor()
    try processor.startSession(configuration: configuration)
    defer { processor.endSession() }
    let input = try FileHandle(forReadingFrom: URL(fileURLWithPath: args[0])); defer { try? input.close() }
    guard !FileManager.default.fileExists(atPath: args[1]), FileManager.default.createFile(atPath: args[1], contents: nil) else { throw NSError(domain: "output-already-exists", code: 1) }
    let output = try FileHandle(forWritingTo: URL(fileURLWithPath: args[1])); defer { try? output.close() }
    let frameBytes = width * height * 3 / 2, started = Date()
    var index = 0, previous: VTFrameProcessorFrame?
    while let bytes = try input.read(upToCount: frameBytes), !bytes.isEmpty {
        guard bytes.count == frameBytes else { throw NSError(domain: "truncated-input-frame", code: 1) }
        let pixel = try buffer(width, height, configuration.sourcePixelBufferAttributes)
        CVPixelBufferLockBaseAddress(pixel, [])
        bytes.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            for plane in 0..<2 {
                let heightPlane = plane == 0 ? height : height / 2
                let offset = plane == 0 ? 0 : width * height
                let stride = CVPixelBufferGetBytesPerRowOfPlane(pixel, plane)
                for row in 0..<heightPlane { memcpy(CVPixelBufferGetBaseAddressOfPlane(pixel, plane)!.advanced(by: row * stride), raw.baseAddress!.advanced(by: offset + row * width), width) }
            }
        }
        CVPixelBufferUnlockBaseAddress(pixel, [])
        guard let frame = VTFrameProcessorFrame(buffer: pixel, presentationTimeStamp: CMTime(value: Int64(index) * denominator, timescale: numerator)) else { throw NSError(domain: "invalid-frame", code: 1) }
        if let previous {
            let destination = try buffer(width, height, configuration.destinationPixelBufferAttributes)
            guard let result = VTFrameProcessorFrame(buffer: destination, presentationTimeStamp: CMTime(value: Int64(index * 2 - 1) * denominator, timescale: numerator * 2)), let parameters = VTFrameRateConversionParameters(sourceFrame: previous, nextFrame: frame, opticalFlow: nil, interpolationPhase: [0.5], submissionMode: index == 1 ? .random : .sequential, destinationFrames: [result]) else { throw NSError(domain: "invalid-parameters", code: 1) }
            let semaphore = DispatchSemaphore(value: 0)
            var failure: Error?
            processor.process(parameters: parameters) { _, error in failure = error; semaphore.signal() }
            guard semaphore.wait(timeout: .now() + 30) == .success else { throw NSError(domain: "processor-timeout", code: 1) }
            if let failure { throw failure }
            try save(destination, output)
        }
        try save(pixel, output)
        previous = frame; index += 1
    }
    guard let previous, index >= 2 else { throw NSError(domain: "need-two-frames", code: 1) }
    // Hold final frame for the final half interval to keep duration exactly unchanged.
    try save(previous.buffer, output)
    emit(["inputFrames": index, "outputFrames": index * 2, "interpolatedFrames": index - 1, "seconds": Date().timeIntervalSince(started), "engine": "VTFrameRateConversionConfiguration"])
}
do {
    let args = Array(CommandLine.arguments.dropFirst())
    if #available(macOS 26.0, *) {
        if args == ["--capabilities"] { emit(["supported": VTFrameRateConversionConfiguration.isSupported]) }
        else { try interpolate(args) }
    } else { throw NSError(domain: "requires-macos26", code: 1) }
} catch { fputs(String(describing: error) + "\n", stderr); exit(1) }
