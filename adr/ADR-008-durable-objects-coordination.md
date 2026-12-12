# ADR-008: Durable Objects for Stateful Coordination

**Status:** Accepted

## Context

Certain platform features require strong consistency and stateful coordination that KV and D1 cannot provide. Examples include real-time IEEE 485 calculations, coaching session management, and booking systems.

From Cloudflare research:

- Durable Objects provide single-threaded, serialized access
- Each object has private persistent storage
- Anti-pattern: global singletons or high-fanout workloads

## Decision

Use Durable Objects for coordination-heavy use cases, modeled around the "coordination atom":

**Use Case Mapping:**

| Feature                 | Coordination Atom       | Durable Object ID                |
| ----------------------- | ----------------------- | -------------------------------- |
| IEEE 485 Calculation    | Per-calculation session | `calc:${userId}:${timestamp}`    |
| Coaching Session        | Per-session             | `session:${coachId}:${clientId}` |
| Battery Quote           | Per-quote               | `quote:${quoteId}`               |
| Community Event         | Per-event               | `event:${eventId}`               |
| Real-time Collaboration | Per-document            | `doc:${docId}`                   |

**Implementation Pattern:**

```typescript
export class CalculationSession implements DurableObject {
  private state: DurableObjectState;
  private storage: DurableObjectStorage;

  constructor(state: DurableObjectState) {
    this.state = state;
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    // Serialized access - no race conditions
    const data = await this.storage.get<CalculationState>("state");

    // Process calculation step
    const updated = await this.processStep(data, request);

    await this.storage.put("state", updated);
    return new Response(JSON.stringify(updated));
  }
}
```

**Anti-Patterns to Avoid:**

1. **Global singleton**: Don't create one DO for all users
2. **High-fanout reads**: Use KV for read-heavy, eventually consistent data
3. **Large state**: Keep DO state <128KB; use R2 for large blobs
4. **Long-running operations**: Avoid blocking; use Queues for background work

**Parent-Child Hierarchies:**

```
Workspace DO (coordinates projects)
  └── Project DO (coordinates tasks)
      └── Task DO (individual task state)
```

## Consequences

### Positive

- Strong consistency for stateful operations
- No distributed locking complexity
- Private storage per object (data isolation)

### Negative

- Single-threaded limits throughput per object
- Geographic affinity may add latency for global users

### Neutral

- Automatic hibernation reduces idle costs

## References

- `ebatt-spec-07-ieee485-calculator-implementation` (calculation sessions)
- `unified-chat-&-video-conferencing-specification.md` (real-time)
- Cloudflare DO Rules: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
