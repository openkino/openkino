import Foundation
import AVFoundation
import Vision
import CoreImage
import ImageIO

func fail(_ message: String) -> NSError { NSError(domain: "LocalVideo", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }

// Host opens managed media read-only on fd 3. No network access or source URL input.
do {
    let bytes = FileHandle.standardInput.readDataToEndOfFile()
    guard bytes.count <= 8192, let request = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
          let action = request["action"] as? String, ["reframe_video", "person_cutout_video"].contains(action)
    else { throw fail("无效本地视频请求") }
    let mime = request["mime"] as? String ?? "video/mp4"
    guard ["video/mp4", "video/quicktime"].contains(mime) else { throw fail("不支持的视频容器") }
    let asset = AVURLAsset(url: URL(fileURLWithPath: "/dev/fd/3"), options: [AVURLAssetOverrideMIMETypeKey: mime])
    let duration = CMTimeGetSeconds(try await asset.load(.duration))
    guard let track = try await asset.loadTracks(withMediaType: .video).first else { throw fail("视频轨道缺失") }
    let size = try await track.load(.naturalSize), transform = try await track.load(.preferredTransform)
    let bounds = CGRect(origin: .zero, size: size).applying(transform)
    let width = Int(abs(bounds.width).rounded()), height = Int(abs(bounds.height).rounded())
    let fps = Double(try await track.load(.nominalFrameRate))
    let pixels: Int = width * height, frames: Double = duration * fps
    let cutoutFits: Bool = pixels <= 1920 * 1080 && duration <= 60 && frames <= 3600
    guard duration.isFinite, duration > 0, duration <= 300, fps.isFinite, fps > 0, fps <= 60,
          width > 0, height > 0, width <= 3840, height <= 3840, pixels <= 3840 * 2160, frames <= 18000,
          action != "person_cutout_video" || cutoutFits
    else { throw fail("视频超出本地处理限制：跟随最长5分钟/4K，抠像最长60秒/1080p，最高60fps") }
    let reader = try AVAssetReader(asset: asset)
    let decoded = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    decoded.alwaysCopiesSampleData = false
    reader.add(decoded)
    let context = CIContext(options: [.cacheIntermediates: false])
    let segment = VNGeneratePersonSegmentationRequest()
    segment.qualityLevel = .accurate
    segment.outputPixelFormat = kCVPixelFormatType_OneComponent8
    let sequence = VNSequenceRequestHandler()
    var writer: AVAssetWriter?, writerInput: AVAssetWriterInput?, adaptor: AVAssetWriterInputPixelBufferAdaptor?
    if action == "person_cutout_video" {
        guard let output = request["output"] as? String, output.hasPrefix("/"), !FileManager.default.fileExists(atPath: output) else { throw fail("无效输出位置") }
        let w = try AVAssetWriter(outputURL: URL(fileURLWithPath: output), fileType: .mov)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.proRes4444, AVVideoWidthKey: width, AVVideoHeightKey: height])
        input.expectsMediaDataInRealTime = false
        let pixelAttributes: [String: Any] = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height, kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()]
        let a = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: pixelAttributes)
        guard w.canAdd(input) else { throw fail("无法创建ProRes输出") }
        w.add(input)
        guard w.startWriting() else { throw w.error ?? fail("无法开始写入") }
        w.startSession(atSourceTime: .zero)
        writer = w; writerInput = input; adaptor = a
    }
    guard reader.startReading() else { throw reader.error ?? fail("无法解码") }
    var samples: [[String: Any]] = [], count = 0, detected = 0, nextSample = 0.0
    var previousMask: CIImage?
    // One function per frame keeps the loop expression small: x86_64 swiftc times out type-checking it inline.
    func process(_ buffer: CMSampleBuffer) throws {
        guard let pixels = CMSampleBufferGetImageBuffer(buffer) else { throw fail("无法读取视频帧") }
        let pts = CMSampleBufferGetPresentationTimeStamp(buffer), seconds = CMTimeGetSeconds(pts)
        guard seconds.isFinite, seconds >= 0, seconds <= 301 else { throw fail("无效帧时间") }
        let transformed = CIImage(cvPixelBuffer: pixels).transformed(by: transform)
        let source = transformed.transformed(by: CGAffineTransform(translationX: -transformed.extent.minX, y: -transformed.extent.minY))
        if action == "reframe_video" {
            if seconds + 0.0001 >= nextSample {
                let face = VNDetectFaceRectanglesRequest()
                guard let cg = context.createCGImage(source, from: source.extent) else { throw fail("无法读取人脸分析帧") }
                try VNImageRequestHandler(cgImage: cg).perform([face])
                let faces: [[Double]] = (face.results ?? []).map { (f: VNFaceObservation) -> [Double] in
                let box = f.boundingBox
                let area: Double = Double(box.width) * Double(box.height)
                return [Double(box.midX), 1.0 - Double(box.midY), area]
            }
                if !faces.isEmpty { detected += 1 }
                samples.append(["seconds": seconds, "faces": faces])
                nextSample = seconds + 0.1
            }
        } else {
            try sequence.perform([segment], on: source, orientation: .up)
            guard let maskBuffer = segment.results?.first?.pixelBuffer, let a = adaptor, let input = writerInput else { throw fail("无法生成人物蒙版") }
            CVPixelBufferLockBaseAddress(maskBuffer, .readOnly)
            if let base = CVPixelBufferGetBaseAddress(maskBuffer) {
                let mw = CVPixelBufferGetWidth(maskBuffer), mh = CVPixelBufferGetHeight(maskBuffer)
                let stride = CVPixelBufferGetBytesPerRow(maskBuffer), values = base.assumingMemoryBound(to: UInt8.self)
                var foreground = 0
                for y in 0..<mh { for x in 0..<mw { if values[y * stride + x] > 127 { foreground += 1 } } }
                if foreground > mw * mh / 100 { detected += 1 }
            }
            CVPixelBufferUnlockBaseAddress(maskBuffer, .readOnly)
            let small = CIImage(cvPixelBuffer: maskBuffer)
            var mask = small.transformed(by: CGAffineTransform(scaleX: CGFloat(width) / small.extent.width, y: CGFloat(height) / small.extent.height))
            // Vision's sequence request maintains temporal state; blend a small
            // previous contribution as well to reduce matte-edge flicker.
            if let previous = previousMask { mask = mask.applyingFilter("CIDissolveTransition", parameters: [kCIInputTargetImageKey: previous, kCIInputTimeKey: 0.15]) }
            // Materialize history so the CI graph stays bounded for long clips.
            guard let frozen = context.createCGImage(mask, from: source.extent, format: .L8, colorSpace: CGColorSpaceCreateDeviceGray()) else { throw fail("无法平滑蒙版") }
            previousMask = CIImage(cgImage: frozen)
            let clear = CIImage(color: .clear).cropped(to: source.extent)
            let composed = source.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: clear, kCIInputMaskImageKey: previousMask!])
            var output: CVPixelBuffer?
            guard let pool = a.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &output) == kCVReturnSuccess, let output else { throw fail("无法分配输出帧") }
            context.render(composed, to: output, bounds: source.extent, colorSpace: CGColorSpaceCreateDeviceRGB())
            var waits = 0
            while !input.isReadyForMoreMediaData {
                if writer?.status == .failed || waits > 3000 { throw writer?.error ?? fail("写入超时") }
                Thread.sleep(forTimeInterval: 0.01); waits += 1
            }
            guard a.append(output, withPresentationTime: pts) else { throw writer?.error ?? fail("视频帧写入失败") }
        }
        count += 1
        guard count <= (action == "person_cutout_video" ? 3600 : 18000) else { throw fail("视频帧数超出限制") }
    }
    while let buffer = decoded.copyNextSampleBuffer() {
        if ProcessInfo.processInfo.thermalState == .critical { throw fail("设备温度过高，请稍后重试") }
        try autoreleasepool { try process(buffer) }
    }
    guard reader.status == .completed, count > 0 else { throw reader.error ?? fail("视频解码未完成") }
    if let writer, let input = writerInput {
        input.markAsFinished()
        writer.endSession(atSourceTime: CMTime(seconds: duration, preferredTimescale: 60000))
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? fail("视频输出未完成") }
    }
    let result: [String: Any] = ["width": width, "height": height, "durationMs": duration * 1000, "fps": fps, "frameCount": count, "detectedFrames": detected, "totalFrames": action == "reframe_video" ? samples.count : count, "samples": samples]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
} catch {
    FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
    exit(1)
}
