// Research-only: 90 synthetic 640x480 NV12 frames, no media/user data or model downloads.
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
func fill(_ pixel: CVPixelBuffer, _ index: Int) {
    CVPixelBufferLockBaseAddress(pixel, [])
    defer { CVPixelBufferUnlockBaseAddress(pixel, []) }
    let width = CVPixelBufferGetWidth(pixel), height = CVPixelBufferGetHeight(pixel)
    let y = CVPixelBufferGetBaseAddressOfPlane(pixel, 0)!.assumingMemoryBound(to: UInt8.self)
    let stride = CVPixelBufferGetBytesPerRowOfPlane(pixel, 0)
    for row in 0..<height { for col in 0..<width { y[row * stride + col] = UInt8((col + index * 4) % width < 100 && row > 120 && row < 360 ? 220 : 16 + (col / 8 + row / 8) % 80) } }
    memset(CVPixelBufferGetBaseAddressOfPlane(pixel, 1), 128, CVPixelBufferGetBytesPerRowOfPlane(pixel, 1) * height / 2)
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
func probe(_ directory: String) throws {
    emit(["os": ProcessInfo.processInfo.operatingSystemVersionString, "superResolutionSupported": VTSuperResolutionScalerConfiguration.isSupported, "superResolutionScaleFactors": VTSuperResolutionScalerConfiguration.supportedScaleFactors, "frameRateConversionSupported": VTFrameRateConversionConfiguration.isSupported])
    for mode in ["superresolution", "interpolation"] {
        do {
            let processor = VTFrameProcessor()
            var sourceAttrs: [String: Any], outputAttrs: [String: Any]
            if mode == "superresolution" {
                let scale = VTSuperResolutionScalerConfiguration.supportedScaleFactors.first ?? 2
                guard VTSuperResolutionScalerConfiguration.isSupported, let config = VTSuperResolutionScalerConfiguration(frameWidth: 640, frameHeight: 480, scaleFactor: scale, inputType: .video, usePrecomputedFlow: false, qualityPrioritization: .normal, revision: .revision1) else { emit(["mode": mode, "status": "unsupported"]); continue }
                emit(["mode": mode, "modelStatus": config.configurationModelStatus.rawValue, "supportedPixelFormats": config.supportedPixelFormats])
                guard config.configurationModelStatus == .ready else { emit(["mode": mode, "status": "model-download-required", "downloadAttempted": false]); continue }
                sourceAttrs = config.sourcePixelBufferAttributes; outputAttrs = config.destinationPixelBufferAttributes
                try processor.startSession(configuration: config)
            } else {
                guard VTFrameRateConversionConfiguration.isSupported, let config = VTFrameRateConversionConfiguration(frameWidth: 640, frameHeight: 480, usePrecomputedFlow: false, qualityPrioritization: .normal, revision: .revision1) else { emit(["mode": mode, "status": "unsupported"]); continue }
                sourceAttrs = config.sourcePixelBufferAttributes; outputAttrs = config.destinationPixelBufferAttributes
                try processor.startSession(configuration: config)
            }
            defer { processor.endSession() }
            let output = directory + "/" + mode + ".nv12"
            FileManager.default.createFile(atPath: output, contents: nil)
            let file = try FileHandle(forWritingTo: URL(fileURLWithPath: output)); defer { try? file.close() }
            let scale = mode == "superresolution" ? (VTSuperResolutionScalerConfiguration.supportedScaleFactors.first ?? 2) : 1
            let started = Date(), width = 640 * scale, height = 480 * scale
            var previous: VTFrameProcessorFrame?, previousOutput: VTFrameProcessorFrame?
            var count = 0
            for index in 0..<90 {
                let pixel = try buffer(640, 480, sourceAttrs); fill(pixel, index)
                let frame = VTFrameProcessorFrame(buffer: pixel, presentationTimeStamp: CMTime(value: Int64(index), timescale: 30))!
                let destination = try buffer(width, height, outputAttrs)
                let timestamp = mode == "interpolation" ? CMTime(value: Int64(index * 2 - 1), timescale: 60) : frame.presentationTimeStamp
                let result = VTFrameProcessorFrame(buffer: destination, presentationTimeStamp: timestamp)!
                let parameters: any VTFrameProcessorParameters
                if mode == "superresolution" {
                    parameters = VTSuperResolutionScalerParameters(sourceFrame: frame, previousFrame: previous, previousOutputFrame: previousOutput, opticalFlow: nil, submissionMode: index == 0 ? .random : .sequential, destinationFrame: result)!
                } else {
                    guard let previous else { previous = frame; continue }
                    parameters = VTFrameRateConversionParameters(sourceFrame: previous, nextFrame: frame, opticalFlow: nil, interpolationPhase: [0.5], submissionMode: index == 1 ? .random : .sequential, destinationFrames: [result])!
                }
                let semaphore = DispatchSemaphore(value: 0)
                var processError: Error?
                processor.process(parameters: parameters) { _, error in processError = error; semaphore.signal() }
                guard semaphore.wait(timeout: .now() + 30) == .success else { throw NSError(domain: "processor-timeout", code: 1) }
                if let processError { throw processError }
                try save(destination, file); count += 1
                previous = frame; previousOutput = result
            }
            let seconds = Date().timeIntervalSince(started)
            emit(["mode": mode, "status": "processed", "output": output, "frames": count, "seconds": seconds, "processedFramesPerSecond": Double(count) / seconds, "sourceSeconds": 3, "outputWidth": width, "outputHeight": height])
        } catch { emit(["mode": mode, "status": "failed", "error": String(describing: error)]) }
    }
}
do {
    guard CommandLine.arguments.count == 2 else { throw NSError(domain: "usage: OpenKinoVTProbe OUTPUT_DIRECTORY", code: 1) }
    let directory = CommandLine.arguments[1]
    try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
    if #available(macOS 26.0, *) { try probe(directory) } else { emit(["status": "requires-macos26"]) }
} catch { emit(["status": "failed", "error": String(describing: error)]); exit(1) }
