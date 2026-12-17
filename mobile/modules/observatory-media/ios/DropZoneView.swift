// A thread's screen as a drop target: photos and videos dragged onto it are
// copied into the app's temp folder (HEIC made JPEG) and handed to the
// JavaScript side, which uploads them and puts their paths in the reply, as
// dropping a file on the Mac app's Read view does.
import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

class DropZoneView: ExpoView, UIDropInteractionDelegate {
  let onDropFiles = EventDispatcher()
  let onDropOver = EventDispatcher()

  private let kinds = [UTType.movie.identifier, UTType.image.identifier]

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIDropInteraction(delegate: self))
  }

  func dropInteraction(_ interaction: UIDropInteraction, canHandle session: UIDropSession) -> Bool {
    session.hasItemsConforming(toTypeIdentifiers: kinds)
  }

  func dropInteraction(_ interaction: UIDropInteraction, sessionDidEnter session: UIDropSession) {
    onDropOver(["over": true])
  }

  func dropInteraction(_ interaction: UIDropInteraction, sessionDidExit session: UIDropSession) {
    onDropOver(["over": false])
  }

  func dropInteraction(_ interaction: UIDropInteraction, sessionDidEnd session: UIDropSession) {
    onDropOver(["over": false])
  }

  func dropInteraction(_ interaction: UIDropInteraction, sessionDidUpdate session: UIDropSession) -> UIDropProposal {
    UIDropProposal(operation: .copy)
  }

  func dropInteraction(_ interaction: UIDropInteraction, performDrop session: UIDropSession) {
    onDropOver(["over": false])
    let providers = session.items.map(\.itemProvider)
    Task {
      var files: [[String: Any]] = []
      var skipped = 0
      for provider in providers {
        if let file = await Self.copy(provider) {
          files.append(file)
        } else {
          skipped += 1
        }
      }
      let got = files
      let left = skipped
      await MainActor.run {
        self.onDropFiles(["files": got, "skipped": left])
      }
    }
  }

  /// The item as a file of ours: a video as it is, a picture as JPEG when
  /// it's HEIC. Nil for anything else, or one that couldn't be read.
  private static func copy(_ provider: NSItemProvider) async -> [String: Any]? {
    let movie = provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier)
    let type = movie ? UTType.movie : UTType.image
    guard provider.hasItemConformingToTypeIdentifier(type.identifier) else { return nil }
    return await withCheckedContinuation { done in
      // The file only lives until this returns: copy it out first.
      provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
        guard let url else { return done.resume(returning: nil) }
        do {
          let ext = url.pathExtension
          let base = provider.suggestedName ?? url.deletingPathExtension().lastPathComponent
          let name = ext.isEmpty ? base : "\(base).\(ext)"
          let out = try MediaFiles.fresh(name)
          try FileManager.default.copyItem(at: url, to: out)
          var file = movie
            ? ["uri": out.absoluteString, "name": name, "size": MediaFiles.size(out)]
            : try MediaFiles.jpegIfNeeded(out, quality: 0.85)
          file["kind"] = movie ? "video" : "image"
          done.resume(returning: file)
        } catch {
          done.resume(returning: nil)
        }
      }
    }
  }
}
