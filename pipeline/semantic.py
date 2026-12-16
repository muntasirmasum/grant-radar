"""Tier 2 semantic index: precompute quantized bge-small-en-v1.5 embeddings and similar grants.

Emits a compact static artifact (`data/embeddings.json`) containing int8-quantized unit
vectors (base64-encoded) plus incremental text hashes so weekly refreshes only re-embed
new or changed notices. Also attaches top-k semantically similar opportunities (`similar`)
onto the emitted `notices.json` items without touching per-notice source files.
"""
from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path
from typing import Callable

import numpy as np

from pipeline.emit import is_opportunity

DEFAULT_MODEL = "BAAI/bge-small-en-v1.5"
EMBEDDING_DIM = 384
SIMILAR_TOP_K = 4
SIMILAR_MIN_SCORE = 0.58


def embedding_text(item: dict) -> str:
    """Build concise, high-signal text representing a notice for semantic embedding."""
    title = (item.get("title") or "").strip()
    summary = (item.get("purpose_tldr") or item.get("synopsis_truncated") or item.get("synopsis") or "").strip()
    if summary.lower() == "not available":
        summary = ""
    topics = ", ".join(t.replace("_", " ") for t in (item.get("topics") or []))
    ic = item.get("primary_ic") or ""
    orgs = ", ".join(item.get("issuing_orgs") or [])
    codes = ", ".join(item.get("activity_codes") or item.get("mechanisms") or [])

    parts = [title]
    if summary:
        parts.append(summary[:600])
    if topics:
        parts.append(f"Topics: {topics}")
    if ic or orgs:
        parts.append(f"Institute: {ic} {orgs}".strip())
    if codes:
        parts.append(f"Mechanism: {codes}")
    return ". ".join(p for p in parts if p)


def text_hash(text: str, model: str = DEFAULT_MODEL) -> str:
    return hashlib.sha256(f"{model}\n{text}".encode("utf-8")).hexdigest()[:16]


def quantize_unit_vectors(vectors: np.ndarray) -> bytes:
    """L2-normalize float vectors and quantize to signed int8 [-127, 127]."""
    arr = np.asarray(vectors, dtype=np.float32)
    if arr.size == 0:
        return b""
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    norms = np.where(norms == 0, 1.0, norms)
    unit = arr / norms
    q = np.clip(np.rint(unit * 127.0), -127, 127).astype(np.int8)
    return q.tobytes()


def dequantize_vectors(raw_b64: str, count: int, dim: int) -> np.ndarray:
    """Decode base64 int8 bytes back into L2-normalized float32 vectors."""
    if count == 0 or not raw_b64:
        return np.zeros((0, dim), dtype=np.float32)
    raw = base64.b64decode(raw_b64)
    arr = np.frombuffer(raw, dtype=np.int8).reshape((count, dim)).astype(np.float32)
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    norms = np.where(norms == 0, 1.0, norms)
    return arr / norms


def _default_embed(texts: list[str], model_name: str = DEFAULT_MODEL) -> np.ndarray:
    from fastembed import TextEmbedding

    model = TextEmbedding(model_name=model_name)
    vecs = list(model.embed(texts))
    return np.asarray(vecs, dtype=np.float32)


def build_semantic_index(
    items: list[dict],
    existing_index: dict | None = None,
    model_name: str = DEFAULT_MODEL,
    embed_fn: Callable[[list[str]], np.ndarray] | None = None,
) -> tuple[dict, dict[str, list[dict]]]:
    """Compute/update quantized embeddings and top-K similar opportunities per notice.

    Returns (embeddings_payload, similar_map) where similar_map maps
    notice_id -> [{"id": other_id, "score": float}, ...].
    """
    if not items:
        return {
            "model": model_name,
            "dim": EMBEDDING_DIM,
            "ids": [],
            "hashes": [],
            "vectors_b64": "",
        }, {}

    # Load reusable cached vectors keyed by (notice_id, hash) if same model.
    cached_vecs: dict[tuple[str, str], np.ndarray] = {}
    if existing_index and existing_index.get("model") == model_name:
        old_ids = existing_index.get("ids") or []
        old_hashes = existing_index.get("hashes") or []
        old_dim = int(existing_index.get("dim") or EMBEDDING_DIM)
        old_b64 = existing_index.get("vectors_b64") or ""
        if len(old_ids) == len(old_hashes) and old_b64:
            try:
                old_mat = dequantize_vectors(old_b64, len(old_ids), old_dim)
                for idx, (nid, h) in enumerate(zip(old_ids, old_hashes)):
                    cached_vecs[(nid, h)] = old_mat[idx]
            except Exception:
                cached_vecs.clear()

    ids: list[str] = []
    hashes: list[str] = []
    to_embed_indices: list[int] = []
    to_embed_texts: list[str] = []
    vectors: list[np.ndarray | None] = [None] * len(items)

    for idx, item in enumerate(items):
        nid = item["notice_id"]
        txt = embedding_text(item)
        h = text_hash(txt, model_name)
        ids.append(nid)
        hashes.append(h)
        cached = cached_vecs.get((nid, h))
        if cached is not None:
            vectors[idx] = cached
        else:
            to_embed_indices.append(idx)
            to_embed_texts.append(txt)

    if to_embed_texts:
        fn = embed_fn or (lambda texts: _default_embed(texts, model_name=model_name))
        fresh = np.asarray(fn(to_embed_texts), dtype=np.float32)
        for pos, idx in enumerate(to_embed_indices):
            vectors[idx] = fresh[pos]

    matrix = np.vstack([v for v in vectors if v is not None]).astype(np.float32)
    dim = int(matrix.shape[1])

    # L2-normalize before quantizing and computing similarities
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    norms = np.where(norms == 0, 1.0, norms)
    unit = matrix / norms

    raw_bytes = quantize_unit_vectors(unit)
    b64 = base64.b64encode(raw_bytes).decode("ascii")

    # Compute top-K semantically similar opportunities for every item
    opp_mask = np.array([is_opportunity(i) for i in items], dtype=bool)
    sim_matrix = unit @ unit.T
    similar_map: dict[str, list[dict]] = {}

    for idx, item in enumerate(items):
        row = sim_matrix[idx].copy()
        row[idx] = -1.0  # exclude self
        row[~opp_mask] = -1.0  # recommend real funding opportunities, not policy chatter
        if not np.any(row >= SIMILAR_MIN_SCORE):
            continue
        top_indices = np.argsort(row)[::-1][:SIMILAR_TOP_K]
        entries = []
        for j in top_indices:
            score = float(row[j])
            if score < SIMILAR_MIN_SCORE:
                break
            entries.append({"id": ids[j], "score": round(score, 3)})
        if entries:
            similar_map[item["notice_id"]] = entries

    payload = {
        "model": model_name,
        "dim": dim,
        "ids": ids,
        "hashes": hashes,
        "vectors_b64": b64,
    }
    return payload, similar_map


def update_embeddings_for_payload(
    root: Path,
    payload: dict,
    model_name: str = DEFAULT_MODEL,
    embed_fn: Callable[[list[str]], np.ndarray] | None = None,
) -> int:
    """Attach `similar` to payload items in-place and write `data/embeddings.json`.

    Returns the number of items embedded.
    """
    emb_path = root / "data" / "embeddings.json"
    existing = None
    if emb_path.exists():
        try:
            existing = json.loads(emb_path.read_text())
        except Exception:
            existing = None

    items = payload.get("items") or []
    emb_payload, similar_map = build_semantic_index(
        items,
        existing_index=existing,
        model_name=model_name,
        embed_fn=embed_fn,
    )
    for item in items:
        sim = similar_map.get(item["notice_id"])
        if sim:
            item["similar"] = sim
        else:
            item.pop("similar", None)

    emb_path.write_text(json.dumps(emb_payload, separators=(",", ":")) + "\n")
    return len(items)
