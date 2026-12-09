import AVFoundation
import Foundation
import Vision

struct Failure: Error { let code: String }
func fail(_ code: String) throws -> Never { throw Failure(code: code) }
let args = CommandLine.arguments
func arg(_ name: String, _ fallback: String? = nil) -> String? {
  guard let index = args.firstIndex(of: name), index + 1 < args.count else { return fallback }
  return args[index + 1]
}

do {
  guard #available(macOS 14.0, *) else { try fail("MACOS_14_REQUIRED") }
  guard args.count >= 3 else { try fail("USAGE") }
  let input = args[1], output = args[2], quality = arg("--quality", "accurate")!
  guard ["accurate", "balanced"].contains(quality) else { try fail("INVALID_QUALITY") }
  let asset = AVURLAsset(url: URL(fileURLWithPath: input))
  guard let track = try await asset.loadTracks(withMediaType: .video).first else { try fail("NO_VIDEO") }
  guard let start = arg("--start-us").flatMap(Int64.init), start >= 0,
        let duration = arg("--duration-us").flatMap(Int64.init), duration > 0 else { try fail("INVALID_RANGE") }
  let reader = try AVAssetReader(asset: asset)
  let requestedStart = CMTime(value: start, timescale: 1_000_000)
  let rangeEnd = requestedStart + CMTime(value: duration, timescale: 1_000_000)
  // FFmpeg decodes the first actual picture after a leading empty edit.
  // AVAssetReader can synthesize a black sample for the edit, which would shift every mask.
  let segments = try await track.load(.segments)
  guard let firstPicture = segments.first(where: { !$0.isEmpty }) else { try fail("NO_VIDEO") }
  let firstPictureTime = firstPicture.timeMapping.target.start
  let rangeStart = max(requestedStart, firstPictureTime)
  guard rangeStart < rangeEnd else { try fail("NO_VIDEO_IN_RANGE") }
  // Start a tick early to discard any clipped overlapping sample at an interior seek.
  let readerStart = max(firstPictureTime, rangeStart - CMTime(value: 1, timescale: 1_000_000))
  reader.timeRange = CMTimeRange(start: readerStart, end: rangeEnd)
  let readerOutput = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  readerOutput.alwaysCopiesSampleData = false
  guard reader.canAdd(readerOutput) else { try fail("READER_FAILED") }
  reader.add(readerOutput)
  let outputURL = URL(fileURLWithPath: output)
  try FileManager.default.createDirectory(at: outputURL.deletingLastPathComponent(), withIntermediateDirectories: true)
  // AVAssetWriter cannot reopen an existing output URL. The editor uses a
  // stable, content-addressed path so a failed attempt must be replaceable.
  if FileManager.default.fileExists(atPath: outputURL.path) { try FileManager.default.removeItem(at: outputURL) }
  let writer = try AVAssetWriter(outputURL: outputURL, fileType: .mp4)
  let size = try await track.load(.naturalSize)
  let width = max(2, Int(abs(size.width).rounded()) / 2 * 2)
  let height = max(2, Int(abs(size.height).rounded()) / 2 * 2)
  let settings: [String: Any] = [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height]
  let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
  writerInput.mediaTimeScale = try await track.load(.naturalTimeScale)
  writerInput.expectsMediaDataInRealTime = false
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: writerInput, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height, kCVPixelBufferIOSurfacePropertiesKey as String: [:]])
  guard writer.canAdd(writerInput) else { try fail("WRITER_FAILED") }
  writer.add(writerInput)
  reader.startReading(); writer.startWriting(); writer.startSession(atSourceTime: .zero)
  let request = VNGeneratePersonSegmentationRequest(); request.qualityLevel = quality == "accurate" ? .accurate : .balanced; request.outputPixelFormat = kCVPixelFormatType_OneComponent8
  var count = 0; var inferenceMs = 0.0; let started = Date(); var lastProgress = -1
  var firstPTS = CMTime.zero
  while let sample = readerOutput.copyNextSampleBuffer() {
    let pts = CMSampleBufferGetPresentationTimeStamp(sample)
    if pts < rangeStart { continue }
    if count == 0 { firstPTS = pts }
    guard let source = CMSampleBufferGetImageBuffer(sample) else { try fail("FRAME_DECODE_FAILED") }
    let inferStart = Date(); try VNImageRequestHandler(cvPixelBuffer: source, orientation: .up, options: [:]).perform([request]); inferenceMs += Date().timeIntervalSince(inferStart) * 1000
    guard let rawMask = request.results?.first?.pixelBuffer else { try fail("NO_MASK") }
    var outputBuffer: CVPixelBuffer?; CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey as String: [:]] as CFDictionary, &outputBuffer)
    guard let outputBuffer else { try fail("BUFFER_ALLOC_FAILED") }
    CVPixelBufferLockBaseAddress(rawMask, .readOnly); CVPixelBufferLockBaseAddress(outputBuffer, [])
    let maskWidth = CVPixelBufferGetWidth(rawMask), maskHeight = CVPixelBufferGetHeight(rawMask)
    let maskBase = CVPixelBufferGetBaseAddress(rawMask)!.assumingMemoryBound(to: UInt8.self)
    let outputBase = CVPixelBufferGetBaseAddress(outputBuffer)!.assumingMemoryBound(to: UInt8.self)
    let sourceWidth = min(width, CVPixelBufferGetWidth(source)), sourceHeight = min(height, CVPixelBufferGetHeight(source))
    for y in 0..<sourceHeight { for x in 0..<sourceWidth {
      let mx = min(maskWidth - 1, x * maskWidth / sourceWidth), my = min(maskHeight - 1, y * maskHeight / sourceHeight)
      let value = maskBase[my * CVPixelBufferGetBytesPerRow(rawMask) + mx]
      let index = y * CVPixelBufferGetBytesPerRow(outputBuffer) + x * 4; outputBase[index] = value; outputBase[index + 1] = value; outputBase[index + 2] = value; outputBase[index + 3] = 255
    } }
    CVPixelBufferUnlockBaseAddress(outputBuffer, []); CVPixelBufferUnlockBaseAddress(rawMask, .readOnly)
    while !writerInput.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 2_000_000) }
    guard adaptor.append(outputBuffer, withPresentationTime: pts - firstPTS) else { try fail("APPEND_FAILED_\(writer.error?.localizedDescription ?? "unknown")") }
    count += 1; let elapsed = max(0.001, Date().timeIntervalSince(started)); let fps = Double(count) / elapsed
    if count - lastProgress >= 15 { let fpsText = String(format: "%.2f", fps); print("{\"frame\":\(count),\"fps\":\"\(fpsText)\",\"quality\":\"\(quality)\"}"); fflush(stdout); lastProgress = count }
  }
  writerInput.markAsFinished()
  await writer.finishWriting()
  guard writer.status == .completed else { try fail("WRITE_FAILED_\(writer.error?.localizedDescription ?? "unknown")") }
  let elapsed = max(0.001, Date().timeIntervalSince(started)); let fpsText = String(format: "%.2f", Double(count) / elapsed); let inferenceText = String(format: "%.1f", inferenceMs)
  print("{\"status\":\"completed\",\"frames\":\(count),\"fps\":\"\(fpsText)\",\"inferenceMs\":\"\(inferenceText)\",\"format\":\"H.264 grayscale matte .mp4\",\"alpha\":false}")
} catch { fputs("{\"error\":\"\(error)\"}\n", stderr); exit(1) }
