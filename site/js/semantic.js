// Tier 2 client-side semantic engine:
// 1. Loads precomputed int8-quantized BAAI/bge-small-en-v1.5 vectors from embeddings.json (~360 KB).
// 2. Supports instant zero-download Rocchio centroid expansion from lexical anchor hits.
// 3. Supports on-demand neural query encoding via Transformers.js (Xenova/bge-small-en-v1.5)
//    when the user enables the "Semantic AI" toggle.

const BGE_QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

let indexPromise = null;
let indexData = null; // { model, dim, ids, idToRow, vectors: Float32Array }

let extractorPromise = null;
let extractor = null;

function decodeBase64Int8(b64) {
  const bin = atob(b64);
  const out = new Int8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    const u = bin.charCodeAt(i);
    out[i] = u > 127 ? u - 256 : u;
  }
  return out;
}

export async function loadEmbeddingsIndex(url = "embeddings.json") {
  if (indexData) return indexData;
  if (!indexPromise) {
    indexPromise = fetch(url)
      .then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp.json();
      })
      .then((raw) => {
        const ids = raw.ids || [];
        const dim = Number(raw.dim || 384);
        const q = decodeBase64Int8(raw.vectors_b64 || "");
        const vectors = new Float32Array(ids.length * dim);
        const idToRow = new Map();
        for (let r = 0; r < ids.length; r++) {
          idToRow.set(ids[r], r);
          const off = r * dim;
          let normSq = 0;
          for (let c = 0; c < dim; c++) {
            const v = q[off + c];
            normSq += v * v;
          }
          const inv = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
          for (let c = 0; c < dim; c++) {
            vectors[off + c] = q[off + c] * inv;
          }
        }
        indexData = { model: raw.model || "BAAI/bge-small-en-v1.5", dim, ids, idToRow, vectors };
        return indexData;
      })
      .catch(() => {
        indexPromise = null;
        return null;
      });
  }
  return indexPromise;
}

export function scoreAgainstVector(idx, queryVec) {
  if (!idx || !queryVec || queryVec.length !== idx.dim) return null;
  const { ids, dim, vectors } = idx;
  let qNormSq = 0;
  for (let c = 0; c < dim; c++) qNormSq += queryVec[c] * queryVec[c];
  if (qNormSq === 0) return null;
  const qInv = 1 / Math.sqrt(qNormSq);

  const scores = new Map();
  for (let r = 0; r < ids.length; r++) {
    const off = r * dim;
    let dot = 0;
    for (let c = 0; c < dim; c++) dot += vectors[off + c] * queryVec[c];
    scores.set(ids[r], dot * qInv);
  }
  return scores;
}

/**
 * Zero-download semantic expansion: compute normalized centroid of top lexical hits
 * in bge-small-en-v1.5 embedding space and score all notices by cosine similarity.
 */
export function expandFromAnchors(idx, anchorIds) {
  if (!idx || !anchorIds?.length) return null;
  const centroid = new Float32Array(idx.dim);
  let used = 0;
  for (const id of anchorIds.slice(0, 4)) {
    const row = idx.idToRow.get(id);
    if (row === undefined) continue;
    const off = row * idx.dim;
    for (let c = 0; c < idx.dim; c++) centroid[c] += idx.vectors[off + c];
    used++;
  }
  if (used === 0) return null;
  return scoreAgainstVector(idx, centroid);
}

/**
 * Lazy-load Transformers.js BGE-small-en-v1.5 query encoder in the browser.
 * Cached by browser Cache API after first load (~33 MB quantized ONNX).
 */
export async function ensureNeuralEncoder(onProgress) {
  if (extractor) return extractor;
  if (!extractorPromise) {
    extractorPromise = (async () => {
      onProgress?.("Loading semantic model…");
      const { pipeline, env } = await import(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/+esm"
      );
      env.allowLocalModels = false;
      const pipe = await pipeline("feature-extraction", "Xenova/bge-small-en-v1.5", {
        dtype: "q8",
      });
      extractor = pipe;
      return pipe;
    })().catch((err) => {
      extractorPromise = null;
      throw err;
    });
  }
  return extractorPromise;
}

const queryVecCache = new Map();

export async function semanticScoreQuery(query, { useNeural = false, anchorIds = [], onProgress } = {}) {
  const idx = await loadEmbeddingsIndex();
  if (!idx) return null;

  const trimmed = (query || "").trim();
  if (!trimmed) return null;

  if (useNeural) {
    try {
      let qVec = queryVecCache.get(trimmed.toLowerCase());
      if (!qVec) {
        const pipe = await ensureNeuralEncoder(onProgress);
        const output = await pipe(BGE_QUERY_PREFIX + trimmed, { pooling: "cls", normalize: true });
        qVec = new Float32Array(output.data);
        queryVecCache.set(trimmed.toLowerCase(), qVec);
      }
      return scoreAgainstVector(idx, qVec);
    } catch {
      // Graceful fallback to centroid expansion if CDN/WASM unavailable
      return expandFromAnchors(idx, anchorIds);
    }
  }

  return expandFromAnchors(idx, anchorIds);
}
