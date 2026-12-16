"""Tests for Tier 2 semantic index & similar-grant precomputation."""
from __future__ import annotations

import json
import numpy as np

from pipeline.semantic import (
    build_semantic_index,
    dequantize_vectors,
    embedding_text,
    quantize_unit_vectors,
    update_embeddings_for_payload,
)


def _fake_embed(texts: list[str]) -> np.ndarray:
    """Deterministic 8-dim embeddings grouping aging/alcohol vs cancer vs policy."""
    vecs = []
    for t in texts:
        low = t.lower()
        v = np.zeros(8, dtype=np.float32)
        if any(k in low for k in ("aging", "alzheimer", "older")):
            v[0], v[1] = 0.9, 0.4
        if any(k in low for k in ("alcohol", "drinking")):
            v[1], v[2] = 0.7, 0.8
        if any(k in low for k in ("cancer", "oncology", "tumor")):
            v[4], v[5] = 0.95, 0.3
        if np.linalg.norm(v) == 0:
            v[7] = 1.0
        vecs.append(v)
    return np.vstack(vecs)


def test_quantize_and_dequantize_preserves_cosine_similarity():
    rng = np.random.default_rng(42)
    vecs = rng.normal(size=(10, 32)).astype(np.float32)
    norms = np.linalg.norm(vecs, axis=1, keepdims=True)
    unit = vecs / norms

    import base64
    b64 = base64.b64encode(quantize_unit_vectors(unit)).decode("ascii")
    restored = dequantize_vectors(b64, 10, 32)
    orig_sim = unit @ unit.T
    rest_sim = restored @ restored.T
    assert np.max(np.abs(orig_sim - rest_sim)) < 0.02


def test_build_semantic_index_finds_similar_opportunities_and_skips_policy():
    items = [
        {"notice_id": "PAR-26-001", "doctype": "PAR", "title": "Aging and Alcohol Use", "topics": ["aging"]},
        {"notice_id": "PAR-26-002", "doctype": "PAR", "title": "Alzheimer Care in Older Adults", "topics": ["aging"]},
        {"notice_id": "RFA-26-003", "doctype": "RFA", "title": "Oncology Tumor Biomarkers", "topics": ["cancer"]},
        {"notice_id": "NOT-26-004", "doctype": "NOT", "title": "Policy Notice on Aging Forms"},
    ]
    emb_payload, sim_map = build_semantic_index(items, model_name="test-model", embed_fn=_fake_embed)
    assert emb_payload["dim"] == 8
    assert len(emb_payload["ids"]) == 4

    # PAR-26-001 should match PAR-26-002 (aging opportunity), NOT NOT-26-004 (policy) or RFA-26-003 (cancer)
    sim_ids = [s["id"] for s in sim_map["PAR-26-001"]]
    assert sim_ids == ["PAR-26-002"]
    assert "NOT-26-004" not in sim_ids
    assert "RFA-26-003" not in sim_ids


def test_incremental_embedding_reuses_cached_vectors():
    items = [
        {"notice_id": "PAR-26-001", "doctype": "PAR", "title": "Aging Research"},
        {"notice_id": "PAR-26-002", "doctype": "PAR", "title": "Cancer Research"},
    ]
    calls = []

    def tracking_embed(texts):
        calls.append(list(texts))
        return _fake_embed(texts)

    first_payload, _ = build_semantic_index(items, model_name="test-model", embed_fn=tracking_embed)
    assert len(calls) == 1 and len(calls[0]) == 2

    # Second run with one unchanged item + one new item should only embed the 1 new item
    items2 = items + [{"notice_id": "PAR-26-003", "doctype": "PAR", "title": "Alcohol Studies"}]
    build_semantic_index(items2, existing_index=first_payload, model_name="test-model", embed_fn=tracking_embed)
    assert len(calls) == 2 and len(calls[1]) == 1
    assert "Alcohol Studies" in calls[1][0]


def test_update_embeddings_for_payload_writes_file_and_attaches_similar(tmp_path):
    (tmp_path / "data").mkdir()
    payload = {
        "generated_at": "2026-12-16T00:00:00Z",
        "items": [
            {"notice_id": "PAR-26-001", "doctype": "PAR", "title": "Aging Cohort", "synopsis_truncated": "Not available"},
            {"notice_id": "PAR-26-002", "doctype": "PAR", "title": "Older Adult Alzheimer Study"},
        ],
    }
    assert "Not available" not in embedding_text(payload["items"][0])
    count = update_embeddings_for_payload(tmp_path, payload, model_name="test-model", embed_fn=_fake_embed)
    assert count == 2
    assert (tmp_path / "data" / "embeddings.json").exists()
    written = json.loads((tmp_path / "data" / "embeddings.json").read_text())
    assert written["ids"] == ["PAR-26-001", "PAR-26-002"]
    assert payload["items"][0]["similar"][0]["id"] == "PAR-26-002"
