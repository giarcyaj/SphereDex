import Foundation
import CoreGraphics
import CoreVideo
import ImageIO
import Vision

/// Detects the Palworld "Dawn of Palpagos" 2nd-edition mark: a small Roman-numeral "II" printed
/// immediately before the copyright line ("II  ©PALWORLD") in the bottom-right corner of the card.
/// A 1st edition has nothing there. The two editions are otherwise identical, so this is the only tell.
///
/// Deliberately conservative: a false positive (calling a 1st edition a 2nd) is worse than a miss, so
/// the two strokes only count when PALWORLD follows them. Everything else, and any failure, returns 1.
///
/// Measured on 2nd Edition cards: the mark is 0.8% of the card height, at 83% across and 98% down. A
/// card in the on-screen guide fills the middle of the frame, so its corner is about three quarters of
/// the way down the FRAME, not in the frame's own corner.
enum EditionDetector {

    // The part of the UPRIGHT frame that can hold the card's corner, for a whole card in the guide, a card
    // held closer than that, and a card number lined up in the short box (its corner is then mid frame).
    // Normalized in Vision's region-of-interest space (origin bottom-left, y points UP): the right 55%, from
    // 40% to 95% of the way down. VNImageRequestHandler applies `orientation` before this ROI, so it always
    // refers to the card the right way up regardless of device rotation.
    private static let cornerROI = CGRect(x: 0.45, y: 0.05, width: 0.55, height: 0.55)

    // The mark is about 0.4% of the image height when the card sits in the guide.
    private static let minTextHeight: Float = 0.003

    // Two strokes, then the copyright line. OCR reads the strokes as I, l, 1 or a bar, which is safe to
    // accept because PALWORLD has to follow. tools/test_edition_mark.cjs runs these three patterns.
    private static let markLine = "(?:^|\\s)[Il1|]\\s?[Il1|](?:\\s+|(?=[^\\w\\s]))\\S{0,3}\\s?PA[LlI1]W"
    // The same strokes when OCR returns them as a line of their own.
    private static let markOnly = "^[Il1|]\\s?[Il1|]$"
    private static let copyright = "PA[LlI1]W"

    // Heavy work stays off the main thread.
    private static let queue = DispatchQueue(label: "app.spheredex.edition", qos: .userInitiated)

    /// Returns 2 if the mark is read directly before the copyright line, else 1.
    /// Runs on a background queue and calls `completion` exactly once.
    static func detect(_ pixelBuffer: CVPixelBuffer,
                       orientation: CGImagePropertyOrientation,
                       completion: @escaping (_ edition: Int) -> Void) {
        queue.async {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate          // .fast misses the small glyphs
            request.usesLanguageCorrection = false         // "II" is not a word; don't autocorrect it away
            request.minimumTextHeight = minTextHeight
            request.recognitionLanguages = ["en-US"]
            request.regionOfInterest = cornerROI           // skip the art and most of the rules text

            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: orientation, options: [:])
            do {
                try handler.perform([request])
            } catch {
                completion(1)                              // any Vision failure -> conservative default
                return
            }

            let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
            // Top candidate only: extra candidates raise the false-positive risk we most want to avoid.
            let lines = observations.compactMap { obs -> (text: String, box: CGRect)? in
                guard let text = obs.topCandidates(1).first?.string else { return nil }
                return (text: text, box: obs.boundingBox)
            }
            if hasMark(lines, frame: frameSize(pixelBuffer, orientation: orientation)) {
                completion(2)
                return
            }
            completion(1)
        }
    }

    /// True only when the two strokes are read directly before the copyright line.
    private static func hasMark(_ lines: [(text: String, box: CGRect)], frame: CGSize) -> Bool {
        if lines.contains(where: { matches($0.text, markLine) }) { return true }
        // The gap before the copyright sign can split one printed line into two. Accept a lone pair of
        // strokes only when PALWORLD starts just to its right, at the same height. Boxes are fractions of
        // the region on each axis, so turn the gap into pixels before comparing it with a height.
        let owners = lines.filter { matches($0.text, copyright) }
        for mark in lines where matches(mark.text.trimmingCharacters(in: .whitespaces), markOnly) {
            for owner in owners {
                let gap = (owner.box.minX - mark.box.maxX) * frame.width
                let height = owner.box.height * frame.height
                let level = mark.box.midY >= owner.box.minY && mark.box.midY <= owner.box.maxY
                if level && gap > -height && gap < 3 * height { return true }
            }
        }
        return false
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }

    /// The frame's size the right way up. The region takes the same share of both sides, so the frame's own
    /// proportions are the region's too.
    private static func frameSize(_ buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation) -> CGSize {
        let w = CGFloat(CVPixelBufferGetWidth(buffer)), h = CGFloat(CVPixelBufferGetHeight(buffer))
        switch orientation {
        case .left, .right, .leftMirrored, .rightMirrored: return CGSize(width: h, height: w)
        default: return CGSize(width: w, height: h)
        }
    }
}
