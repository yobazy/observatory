// The iPhone app's own native bits for photos and videos in a reply: a view
// that takes photos and videos dragged onto it (from Photos or Files, in
// Split View or Slide Over, or another app on the same screen), and HEIC
// made JPEG, so what the machine gets is a file its agent can read.
import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

public class ObservatoryMediaModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ObservatoryMedia")

    // A picture the machine's agent may not read (HEIC, TIFF) as a JPEG
    // beside it; any other file as it is.
    AsyncFunction("toJpeg") { (uri: URL, quality: Double) -> [String: Any] in
      return try MediaFiles.jpegIfNeeded(uri, quality: quality)
    }

    View(DropZoneView.self) {
      Events("onDropFiles", "onDropOver")
    }
  }
}

enum MediaFiles {
  /// Where dropped and converted files are kept until they've gone up.
  static func folder() throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("observatory-attach", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  /// A fresh file in `folder()` named `name`, which stays readable.
  static func fresh(_ name: String) throws -> URL {
    let stamp = String(Int(Date().timeIntervalSince1970 * 1000), radix: 36)
    let clean = name.replacingOccurrences(of: "/", with: "-")
    return try folder().appendingPathComponent("\(stamp)-\(clean.isEmpty ? "file" : clean)")
  }

  static let needsJpeg: Set<String> = ["heic", "heif", "tif", "tiff", "dng"]

  static func size(_ url: URL) -> Int {
    (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
  }

  static func jpegIfNeeded(_ url: URL, quality: Double) throws -> [String: Any] {
    let ext = url.pathExtension.lowercased()
    if !needsJpeg.contains(ext) {
      return ["uri": url.absoluteString, "name": url.lastPathComponent, "size": size(url)]
    }
    guard let image = UIImage(contentsOfFile: url.path), let data = image.jpegData(compressionQuality: CGFloat(quality)) else {
      throw Exception(name: "NotAPicture", description: "Couldn't read \(url.lastPathComponent) as a picture")
    }
    let base = url.deletingPathExtension().lastPathComponent
    let out = try fresh("\(base).jpg")
    try data.write(to: out)
    return ["uri": out.absoluteString, "name": "\(base).jpg", "size": data.count]
  }
}
