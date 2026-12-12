# ADR-005: Embedding Model Selection for Semantic Search

**Status:** Accepted

## Context

Multiple specifications reference embedding dimensions (384, 768, 1536) without consistent model selection rationale. The platform requires semantic search for battery specifications, coaching content, and community resources with different accuracy/latency tradeoffs.

From config inventory:

- Multiple embedding dimension values detected
- No standardized model selection across platforms
- Performance requirements vary: <100ms API response target

## Decision

Standardize on a tiered embedding model strategy based on use case:

**Model Selection Matrix:**

| Use Case             | Model                  | Dimensions | Latency | Accuracy |
| -------------------- | ---------------------- | ---------- | ------- | -------- |
| **Real-time search** | all-MiniLM-L6-v2       | 384        | <10ms   | Good     |
| **Standard search**  | all-mpnet-base-v2      | 768        | <30ms   | Better   |
| **High-accuracy**    | text-embedding-3-large | 1536       | <100ms  | Best     |

**Platform Assignments:**

- **eBatt**: 768-dim for battery search (technical accuracy critical)
- **CoachGrow**: 384-dim for real-time coaching suggestions
- **OneSong**: 768-dim for community content matching

**Implementation Requirements:**

1. Store dimension in `schema/config.json` as `embeddingDimension`
2. Vector DB collections must specify dimension at creation
3. Mixed-dimension queries not supported (filter by collection)

**Qdrant Configuration:**

```json
{
  "vectors": {
    "size": 768,
    "distance": "Cosine",
    "on_disk": true,
    "hnsw_config": {
      "m": 16,
      "ef_construct": 100
    }
  }
}
```

## Consequences

### Positive

- Consistent embedding dimensions per platform
- Performance predictability for capacity planning
- Cost optimization (smaller models where sufficient)

### Negative

- Cross-platform semantic search requires dimension alignment
- Model upgrades require re-embedding existing content

### Neutral

- All selected models support CPU inference (no GPU requirement)

## References

- `ebatt-spec-06D-battery-algorithm-search-criteria` (search patterns)
- `unified-mcp-spec.md` (embedding references)
- Config inventory: embedding dimension detections
