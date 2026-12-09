import Foundation
import Vision
import ImageIO
import CoreVideo
import CoreGraphics

struct OpenKinoCutoutFailure: Error { let code: String }
func fail(_ code:String) throws -> Never { throw OpenKinoCutoutFailure(code:code) }

// Interactive, bounded on-device request. The host passes an already-open image
// on fd3; the only output pixels are a grayscale PNG on fd4. No path or URL input.
do {
    let control=FileHandle.standardInput.readDataToEndOfFile()
    guard control.count<=4096, let input=try JSONSerialization.jsonObject(with:control) as? [String:Any], Set(input.keys).isSubset(of:["instances"]) else {try fail("INVALID_INPUT")}
    let thermal=ProcessInfo.processInfo.thermalState
    if thermal == .serious || thermal == .critical {try fail("THERMAL_WAIT")}
    let bytes=FileHandle(fileDescriptor:3,closeOnDealloc:false).readDataToEndOfFile()
    guard bytes.count>0,bytes.count<=80*1024*1024,let source=CGImageSourceCreateWithData(bytes as CFData,nil),
          let properties=CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],
          let width=properties[kCGImagePropertyPixelWidth] as? Int,let height=properties[kCGImagePropertyPixelHeight] as? Int,
          width>0,height>0,width<=16384,height<=16384,width*height<=24_000_000 else {try fail("IMAGE_LIMIT")}
    guard let image=CGImageSourceCreateThumbnailAtIndex(source,0,[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:max(width,height)] as CFDictionary) else {try fail("DECODE_FAILED")}
    let request=VNGenerateForegroundInstanceMaskRequest()
    request.revision=VNGenerateForegroundInstanceMaskRequestRevision1
    request.preferBackgroundProcessing=true
    let handler=VNImageRequestHandler(cgImage:image,options:[:])
    try handler.perform([request])
    guard let observation=request.results?.first,!observation.allInstances.isEmpty else {try fail("NO_FOREGROUND")}
    var selected=observation.allInstances
    if let supplied=input["instances"] {
        guard let ids=supplied as? [Int],ids.count>0,ids.count<=100,Set(ids).count==ids.count,ids.allSatisfy({$0>0 && $0<=255 && observation.allInstances.contains($0)}) else {try fail("INVALID_INSTANCES")}
        selected=IndexSet(ids)
    }
    let mask=try observation.generateScaledMaskForImage(forInstances:selected,from:handler)
    let w=CVPixelBufferGetWidth(mask),h=CVPixelBufferGetHeight(mask)
    guard w==image.width,h==image.height,w*h<=24_000_000 else {try fail("MASK_SIZE")}
    CVPixelBufferLockBaseAddress(mask,.readOnly)
    defer {CVPixelBufferUnlockBaseAddress(mask,.readOnly)}
    guard let base=CVPixelBufferGetBaseAddress(mask) else {try fail("MASK_BUFFER")}
    let row=CVPixelBufferGetBytesPerRow(mask),format=CVPixelBufferGetPixelFormatType(mask)
    var gray=Data(count:w*h)
    try gray.withUnsafeMutableBytes { (out:UnsafeMutableRawBufferPointer) in
        guard let target=out.baseAddress?.assumingMemoryBound(to:UInt8.self) else {try fail("MASK_BUFFER")}
        for y in 0..<h {
            for x in 0..<w {
                if format == kCVPixelFormatType_OneComponent32Float {
                    let value=base.advanced(by:y*row).assumingMemoryBound(to:Float.self)[x]
                    guard value.isFinite else {try fail("MASK_BUFFER")}
                    target[y*w+x]=UInt8((max(0,min(1,value))*255).rounded())
                } else if format == kCVPixelFormatType_OneComponent8 {
                    target[y*w+x]=base.advanced(by:y*row).assumingMemoryBound(to:UInt8.self)[x]
                } else {try fail("MASK_FORMAT")}
            }
        }
    }
    guard let provider=CGDataProvider(data:gray as CFData),let cg=CGImage(width:w,height:h,bitsPerComponent:8,bitsPerPixel:8,bytesPerRow:w,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGBitmapInfo(rawValue:CGImageAlphaInfo.none.rawValue),provider:provider,decode:nil,shouldInterpolate:false,intent:.defaultIntent) else {try fail("MASK_BUFFER")}
    let png=NSMutableData()
    guard let destination=CGImageDestinationCreateWithData(png,"public.png" as CFString,1,nil) else {try fail("ENCODE_FAILED")}
    CGImageDestinationAddImage(destination,cg,nil)
    guard CGImageDestinationFinalize(destination),png.length<=32*1024*1024 else {try fail("ENCODE_FAILED")}
    FileHandle(fileDescriptor:4,closeOnDealloc:false).write(png as Data)
    let result:[String:Any]=["version":1,"method":"apple-vision-foreground-v1","width":w,"height":h,"instances":Array(observation.allInstances),"selected":Array(selected),"maskBytes":png.length]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:result,options:[.sortedKeys]))
} catch {
    let code=(error as? OpenKinoCutoutFailure)?.code ?? "VISION_FAILED"
    if let result=try? JSONSerialization.data(withJSONObject:["error":code]){FileHandle.standardOutput.write(result)}
    #if OPENKINO_NATIVE_ACCEPTANCE
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    #endif
    exit(1)
}
