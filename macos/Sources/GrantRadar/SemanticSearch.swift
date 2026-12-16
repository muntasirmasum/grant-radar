import Foundation
import GrantRadarCore
import NaturalLanguage

/// On-device Tier 2 semantic scorer using Apple's built-in NLEmbedding (macOS NaturalLanguage).
/// Runs 100% locally with zero model downloads and caches normalized notice vectors in memory.
actor OnDeviceSemanticScorer {
    private var embedding: NLEmbedding?
    private var initialized = false
    private var vectorCache: [String: [Double]] = [:]

    private func loadEmbedding() -> NLEmbedding? {
        if !initialized {
            initialized = true
            embedding = NLEmbedding.sentenceEmbedding(for: .english)
        }
        return embedding
    }

    func score(query: String, items: [Notice]) -> [String: Double]? {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let emb = loadEmbedding(), let qVec = emb.vector(for: trimmed) else {
            return nil
        }
        let qNorm = norm(qVec)
        guard qNorm > 0 else { return nil }

        var scores: [String: Double] = [:]
        for item in items {
            let vec: [Double]
            if let cached = vectorCache[item.noticeId] {
                vec = cached
            } else {
                let text = [item.title, RadarLogic.cleanSynopsis(item)].compactMap { $0 }.joined(separator: ". ")
                guard let v = emb.vector(for: String(text.prefix(500))) else { continue }
                let n = norm(v)
                guard n > 0 else { continue }
                vec = v.map { $0 / n }
                vectorCache[item.noticeId] = vec
            }
            var dot = 0.0
            for i in 0..<min(qVec.count, vec.count) {
                dot += (qVec[i] / qNorm) * vec[i]
            }
            if dot > 0 {
                scores[item.noticeId] = dot
            }
        }
        return scores
    }

    private func norm(_ v: [Double]) -> Double {
        sqrt(v.reduce(0.0) { $0 + $1 * $1 })
    }
}
