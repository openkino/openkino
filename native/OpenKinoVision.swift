import Foundation
import Vision
import ImageIO
import CoreML
import AVFoundation
import CoreImage

func deferredReason(allowLowPower: Bool = false) -> String? {
    let info = ProcessInfo.processInfo
    if info.thermalState == .serious || info.thermalState == .critical { return "thermal" }
    #if !OPENKINO_NATIVE_ACCEPTANCE
    if !allowLowPower && info.isLowPowerModeEnabled { return "lowPower" }
    #endif
    return nil
}

func recognize(_ image: CGImage) throws -> (String, [[String: Any]], Bool) {
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    let supported = try text.supportedRecognitionLanguages()
    text.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"].filter { supported.contains($0) }
    text.usesLanguageCorrection = false
    try useBackgroundCPU(text)
    try VNImageRequestHandler(cgImage: image).perform([text])
    let lines = (text.results ?? []).compactMap { result -> [String: Any]? in
        guard let candidate = result.topCandidates(1).first else { return nil }
        return ["text": String(candidate.string.prefix(1000)), "confidence": candidate.confidence]
    }
    let combined = lines.compactMap { $0["text"] as? String }.joined(separator: "\n")
    return (String(combined.prefix(12000)), Array(lines.prefix(300)), combined.count > 12000 || lines.count > 300)
}

func useBackgroundCPU(_ request: VNRequest) throws {
    for (stage, devices) in try request.supportedComputeStageDevices {
        guard let cpu = devices.first(where: { if case .cpu = $0 { return true }; return false }) else {
            throw NSError(domain: "CPUUnavailable", code: 9)
        }
        request.setComputeDevice(cpu, for: stage)
    }
}

// Single bounded request per low-priority child. The host owns media access;
// Images arrive as pixels; video is an already-open managed file inherited on fd 3.
// No caller-supplied filesystem path or remote URL is accepted.
var requestedAction = ""
do {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard input.count <= 24 * 1024 * 1024,
          let request = try JSONSerialization.jsonObject(with: input) as? [String: Any],
          let action = request["action"] as? String else { throw NSError(domain: "Input", code: 1) }
    requestedAction = action
    var output: [String: Any]
    if action == "systemStatus" {
        output = ["lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled,
                  "thermal": ProcessInfo.processInfo.thermalState.rawValue]
    } else if (action == "analyze" || action == "analyzeVideo" || action == "mouthFrames"), let reason = deferredReason(allowLowPower: action == "mouthFrames") {
        output = ["deferred": reason]
    } else if action == "subjectFrames" {
        if let reason = deferredReason(allowLowPower: true) { throw NSError(domain: "SubjectDeferred-\(reason)", code: 20) }
        let mime = request["mime"] as? String ?? "video/mp4"
        guard ["video/mp4", "video/quicktime"].contains(mime) else { throw NSError(domain:"SubjectMime",code:20) }
        let asset = AVURLAsset(url:URL(fileURLWithPath:"/dev/fd/3"),options:[AVURLAssetOverrideMIMETypeKey:mime])
        let duration = CMTimeGetSeconds(try await asset.load(.duration))
        let subjectTracks = try await asset.loadTracks(withMediaType:.video)
        guard let subjectTrack=subjectTracks.first else { throw NSError(domain:"SubjectVideoTrack",code:20) }
        let sourceFps=Double(try await subjectTrack.load(.nominalFrameRate))
        let start = request["start"] as? Double ?? 0, end = request["end"] as? Double ?? duration
        let rate = request["sampleFps"] as? Double ?? 5
        let matteSize = request["matteMaxSize"] as? Int ?? 256
        let sampleTimes = request["sampleTimes"] as? [Double]
        if end > duration + 0.001 { throw NSError(domain:"SubjectRange",code:20,userInfo:[NSLocalizedDescriptionKey:"Subject end \(end) exceeds native video duration \(duration); inspect video duration and choose a bounded range"]) }
        guard start.isFinite, end.isFinite, rate.isFinite, start >= 0, end > start, end <= duration + 0.001,
              rate > 0, rate <= 30, sampleTimes != nil || ceil((end-start)*rate) <= 1800,
              matteSize >= 64, matteSize <= 512 else { throw NSError(domain:"SubjectBudget",code:20) }
        if let times = sampleTimes {
            guard !times.isEmpty, times.count <= 12, times.allSatisfy({ $0.isFinite && $0 >= start && $0 < end }),
                  zip(times, times.dropFirst()).allSatisfy({ $0.0 < $0.1 }) else {
                throw NSError(domain:"SubjectSampleTimes",code:20)
            }
        }
        let generator = AVAssetImageGenerator(asset:asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width:1568,height:1568)
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let context = CIContext(options:[.useSoftwareRenderer:true])
        let segment=VNGeneratePersonSegmentationRequest(), sequence=VNSequenceRequestHandler()
        segment.qualityLevel = .accurate
        segment.outputPixelFormat = kCVPixelFormatType_OneComponent8
        if request["compute"] as? String == "cpu" { try useBackgroundCPU(segment) }
        var samples:[[String:Any]] = [], width=0, height=0
        let times = sampleTimes ?? (0..<Int(ceil((end-start)*rate))).map { start + Double($0) / rate }
        for time in times {
            if let reason = deferredReason(allowLowPower:true) { throw NSError(domain:"SubjectDeferred-\(reason)",code:20) }
            let (image, actual) = try await generator.image(at:CMTime(seconds:time,preferredTimescale:60000))
            let seconds = CMTimeGetSeconds(actual)
            if seconds < start - 0.00001 || seconds >= end || seconds <= (samples.last?["seconds"] as? Double ?? -1) { continue }
            try autoreleasepool {
                width=image.width; height=image.height
                let face=VNDetectFaceRectanglesRequest(), body=VNDetectHumanRectanglesRequest()
                body.upperBodyOnly = false
                let hand=VNDetectHumanHandPoseRequest(), salient=VNGenerateObjectnessBasedSaliencyImageRequest()
                let requests:[VNRequest]=[face,body,hand,salient]
                if request["compute"] as? String == "cpu" { for r in requests { try useBackgroundCPU(r) } }
                try VNImageRequestHandler(cgImage:image).perform(requests)
                if request["matte"] as? Bool == true { try sequence.perform([segment],on:image) }
                var boxes:[[String:Any]]=[]
                func append(_ kind:String,_ rect:CGRect,_ confidence:Float) {
                    let x=max(0,min(1,rect.minX)), y=max(0,min(1,1-rect.maxY))
                    boxes.append(["kind":kind,"box":[x,y,max(0,min(1-x,rect.width)),max(0,min(1-y,rect.height))],"confidence":confidence])
                }
                for f in face.results ?? [] { append("face",f.boundingBox,f.confidence) }
                for b in body.results ?? [] { append("body",b.boundingBox,b.confidence) }
                for h in hand.results ?? [] {
                    let points=try h.recognizedPoints(.all).values.filter{$0.confidence > 0}
                    if let x=points.map({$0.location.x}).min(), let x1=points.map({$0.location.x}).max(),
                       let y=points.map({$0.location.y}).min(), let y1=points.map({$0.location.y}).max() {
                        append("hand",CGRect(x:x,y:y,width:x1-x,height:y1-y),h.confidence)
                    }
                }
                for s in salient.results?.first?.salientObjects ?? [] { append("salient",s.boundingBox,s.confidence) }
                var sample:[String:Any]=["seconds":seconds,"boxes":Array(boxes.prefix(100))]
                if let pixels=segment.results?.first?.pixelBuffer {
                    // Vision's mask raster can have a different aspect ratio
                    // from the oriented source. It spans the FULL image.
                    let ci=CIImage(cvPixelBuffer:pixels), scale=min(1,Double(matteSize)/Double(max(width,height)))
                    let mw=max(1,Int((Double(width)*scale).rounded())), mh=max(1,Int((Double(height)*scale).rounded()))
                    let resized=ci.transformed(by:CGAffineTransform(scaleX:Double(mw)/ci.extent.width,y:Double(mh)/ci.extent.height))
                    if let mask=context.createCGImage(resized,from:resized.extent,format:.L8,colorSpace:CGColorSpaceCreateDeviceGray()) {
                        let data=NSMutableData()
                        if let dest=CGImageDestinationCreateWithData(data,"public.png" as CFString,1,nil) {
                            CGImageDestinationAddImage(dest,mask,nil)
                            guard CGImageDestinationFinalize(dest) else { throw NSError(domain:"SubjectMatte",code:21) }
                            sample["matte"]=["png":(data as Data).base64EncodedString(),"width":mask.width,"height":mask.height]
                        }
                    }
                }
                samples.append(sample)
            }
        }
        output=["version":1,"method":"apple-vision-subjects-v1","width":width,"height":height,"start":start,"end":end,"sampleFps":rate,"sourceDuration":duration,"sourceFps":sourceFps,"samples":samples]
    } else if action == "mouthFrames" {
        // The worker supplies an already-open, read-only video on fd 3. Never
        // accept caller paths/URLs. Decode every presentation frame in range;
        // retain actual PTS, missing faces and both lip contours for auditing.
        let mime = request["mime"] as? String ?? "video/mp4"
        guard ["video/mp4", "video/quicktime"].contains(mime) else { throw NSError(domain: "MouthMime", code: 12) }
        let asset = AVURLAsset(url: URL(fileURLWithPath: "/dev/fd/3"), options: [AVURLAssetOverrideMIMETypeKey: mime])
        let duration = CMTimeGetSeconds(try await asset.load(.duration))
        let tracks = try await asset.loadTracks(withMediaType: .video)
        guard let track = tracks.first,
              let start = request["start"] as? Double, let end = request["end"] as? Double,
              start.isFinite, end.isFinite, start >= 0, end > start, end <= duration + 0.001
        else { throw NSError(domain: "MouthRange", code: 12) }
        let frameDuration = try await track.load(.minFrameDuration)
        let frameSeconds = CMTimeGetSeconds(frameDuration)
        let nominalFPS = Double(try await track.load(.nominalFrameRate))
        let fps = frameSeconds.isFinite && frameSeconds > 0 ? 1 / frameSeconds : nominalFPS
        let transform = try await track.load(.preferredTransform)
        let angle = atan2(transform.b, transform.a)
        let orientation: CGImagePropertyOrientation = abs(angle - .pi / 2) < 0.1 ? .right :
            abs(angle + .pi / 2) < 0.1 ? .left : abs(angle) > 3 ? .down : .up
        let reader = try AVAssetReader(asset: asset)
        // Starting a reader at a fractional-frame time can produce a clipped
        // first sample stamped with that requested time. Begin one frame early
        // and filter by original PTS below; never manufacture a boundary frame.
        let readStart = max(0, (floor(start * fps) - 1) / fps)
        reader.timeRange = CMTimeRange(start: CMTime(seconds: readStart, preferredTimescale: 60000),
            end: CMTime(seconds: end, preferredTimescale: 60000))
        let decoded = AVAssetReaderTrackOutput(track: track, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        decoded.alwaysCopiesSampleData = false
        reader.add(decoded)
        guard reader.startReading() else { throw reader.error ?? NSError(domain: "MouthReader", code: 13) }
        var samples: [[String: Any]] = []
        while let buffer = decoded.copyNextSampleBuffer() {
            // This is an explicit foreground measurement, not background
            // indexing. Low Power mode is allowed; thermal deferral remains.
            if let reason = deferredReason(allowLowPower: true) {
                reader.cancelReading()
                FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: ["deferred": reason]))
                exit(0)
            }
            try autoreleasepool {
                let seconds = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(buffer))
                guard seconds >= start - 0.00001, seconds < end,
                      let pixels = CMSampleBufferGetImageBuffer(buffer) else { return }
                let face = VNDetectFaceLandmarksRequest()
                try useBackgroundCPU(face)
                try VNImageRequestHandler(cvPixelBuffer: pixels, orientation: orientation).perform([face])
                let rotated = orientation == .left || orientation == .right
                let width = Double(rotated ? CVPixelBufferGetHeight(pixels) : CVPixelBufferGetWidth(pixels))
                let height = Double(rotated ? CVPixelBufferGetWidth(pixels) : CVPixelBufferGetHeight(pixels))
                let faces: [[String: Any]] = (face.results ?? []).map { f in
                    let bb = f.boundingBox
                    // Output image-normalised, top-left coordinates. Compute
                    // area in pixels to avoid aspect-ratio/roll bias.
                    func points(_ region: VNFaceLandmarkRegion2D?) -> [[Double]] {
                        return (region?.normalizedPoints ?? []).map { p in
                            [Double(bb.minX + p.x * bb.width), 1 - Double(bb.minY + p.y * bb.height)]
                        }
                    }
                    let inner = points(f.landmarks?.innerLips), outer = points(f.landmarks?.outerLips)
                    var area = 0.0, mouthWidth = 0.0
                    if inner.count >= 3 {
                        for i in inner.indices {
                            let j = (i + 1) % inner.count
                            area += (inner[i][0] * inner[j][1] - inner[j][0] * inner[i][1]) * width * height / 2
                        }
                    }
                    for p in outer { for q in outer {
                        mouthWidth = max(mouthWidth, hypot((p[0] - q[0]) * width, (p[1] - q[1]) * height))
                    } }
                    return ["box": [Double(bb.minX), 1 - Double(bb.maxY), Double(bb.width), Double(bb.height)],
                            "confidence": f.confidence, "landmarkConfidence": f.landmarks?.confidence ?? 0,
                            "yaw": f.yaw?.doubleValue ?? 0, "roll": f.roll?.doubleValue ?? 0,
                            "innerLips": inner, "outerLips": outer, "mouthWidthPixels": mouthWidth,
                            "aperture": mouthWidth > 0 ? abs(area) / (mouthWidth * mouthWidth) : 0]
                }
                samples.append(["seconds": seconds, "faces": faces])
            }
        }
        guard reader.status == .completed else { throw reader.error ?? NSError(domain: "MouthDecode", code: 14) }
        output = ["version": 1, "method": "apple-vision-mouth-frames-v1", "fps": fps,
                  "start": start, "end": end, "samples": samples]
    } else if action == "analyzeVideo" {
        let asset = AVURLAsset(url: URL(fileURLWithPath: "/dev/fd/3"), options: [AVURLAssetOverrideMIMETypeKey: "video/mp4"])
        let duration = CMTimeGetSeconds(try await asset.load(.duration))
        let tracks = try await asset.loadTracks(withMediaType: .video)
        guard let track = tracks.first else { throw NSError(domain: "VideoTrack", code: 10) }
        let size = try await track.load(.naturalSize)
        guard duration.isFinite, duration > 0, duration <= 7200,
              abs(size.width * size.height) <= 80_000_000 else {
            throw NSError(domain: "VideoBudget", code: 10)
        }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1568, height: 1568)
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        var samples: [[String: Any]] = [], truncated = false
        for fraction in [0.0, 0.25, 0.5, 0.75, 0.95] {
            if let reason = deferredReason() {
                let result = try JSONSerialization.data(withJSONObject: ["deferred": reason])
                FileHandle.standardOutput.write(result)
                exit(0)
            }
            let requested = duration * fraction
            let (image, actual) = try await generator.image(at: CMTime(seconds: requested, preferredTimescale: 600))
            let seconds = CMTimeGetSeconds(actual)
            guard seconds.isFinite, seconds >= 0, seconds <= duration else { throw NSError(domain: "VideoTime", code: 11) }
            if samples.contains(where: { abs(($0["seconds"] as? Double ?? -1) - seconds) < 0.001 }) { continue }
            let (text, _, capped) = try recognize(image)
            truncated = truncated || capped
            samples.append(["seconds": seconds, "requestedSeconds": requested, "text": text])
        }
        let combined = samples.compactMap { $0["text"] as? String }.joined(separator: "\n")
        output = ["version": 1, "method": "apple-vision-video-ocr-v1", "kind": "video",
                  "sampling": "five-frames-v1", "duration": duration, "samples": samples,
                  "ocrText": String(combined.prefix(12000)), "truncated": truncated || combined.count > 12000]
    } else if action == "analyze" {
        guard let encoded = request["image"] as? String,
              let bytes = Data(base64Encoded: encoded), bytes.count <= 6 * 1024 * 1024,
              let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 2048
              ] as CFDictionary) else { throw NSError(domain: "Image", code: 2) }
        let text = VNRecognizeTextRequest()
        text.recognitionLevel = .accurate
        let supported = try text.supportedRecognitionLanguages()
        text.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"].filter { supported.contains($0) }
        text.usesLanguageCorrection = false
        try useBackgroundCPU(text)
        let feature = VNGenerateImageFeaturePrintRequest()
        feature.revision = VNGenerateImageFeaturePrintRequestRevision2
        try useBackgroundCPU(feature)
        try VNImageRequestHandler(cgImage: image).perform([text, feature])
        guard let observation = feature.results?.first else { throw NSError(domain: "Feature", code: 3) }
        let archive = try NSKeyedArchiver.archivedData(withRootObject: observation, requiringSecureCoding: true)
        let lines = (text.results ?? []).compactMap { result -> [String: Any]? in
            guard let candidate = result.topCandidates(1).first else { return nil }
            return ["text": String(candidate.string.prefix(1000)), "confidence": candidate.confidence]
        }
        let combined = lines.compactMap { $0["text"] as? String }.joined(separator: "\n")
        output = ["version": 1, "method": "apple-vision-ocr-feature-v1", "ocrText": String(combined.prefix(12000)),
                  "truncated": combined.count > 12000 || lines.count > 300, "lines": Array(lines.prefix(300)),
                  "feature": archive.base64EncodedString(), "featureRevision": feature.revision,
                  "languages": text.recognitionLanguages, "width": image.width, "height": image.height]
    } else if action == "compare" {
        func decode(_ value: String) throws -> VNFeaturePrintObservation {
            guard let data = Data(base64Encoded: value), data.count <= 65536,
                  let observation = try NSKeyedUnarchiver.unarchivedObject(ofClass: VNFeaturePrintObservation.self, from: data)
            else { throw NSError(domain: "Feature", code: 4) }
            return observation
        }
        guard let seed = request["feature"] as? String, let candidates = request["candidates"] as? [[String: String]], candidates.count <= 2000 else {
            throw NSError(domain: "Compare", code: 5)
        }
        let original = try decode(seed)
        var matches: [[String: Any]] = []
        for candidate in candidates {
            guard let key = candidate["key"], let value = candidate["feature"] else { throw NSError(domain: "Compare", code: 6) }
            var distance: Float = 0
            try original.computeDistance(&distance, to: decode(value))
            guard distance.isFinite else { throw NSError(domain: "Distance", code: 7) }
            matches.append(["key": key, "distance": distance])
        }
        output = ["matches": matches]
    } else { throw NSError(domain: "Action", code: 8) }
    let result = try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys])
    FileHandle.standardOutput.write(result)
} catch {
    if requestedAction == "subjectFrames" { FileHandle.standardError.write(Data("\((error as NSError).domain): \(error.localizedDescription)\n".utf8)) }
    #if OPENKINO_NATIVE_ACCEPTANCE
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    #endif
    FileHandle.standardError.write(Data("Apple Vision request failed\n".utf8))
    exit(1)
}
