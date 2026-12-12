# ADR-003: AG-UI Protocol for Agent-Frontend Communication

**Status:** Accepted

## Context

The platform requires real-time communication between AI agents and frontend applications for features like streaming responses, tool execution, and generative UI. The specifications extensively reference AG-UI (1069 pattern matches) but lack unified implementation guidance.

From decision candidates analysis:

- AG-UI is the most frequently referenced pattern (1069 occurrences)
- Multiple specs define custom event types without standardization
- Risk of fragmented implementations across eBatt, CoachGrow, and OneSong

## Decision

Adopt AG-UI (Agent-User Interaction Protocol) as the standard for all agent-frontend communication:

**Core Implementation:**

1. **Transport Layer**
   - HTTP POST for commands (client → agent)
   - Server-Sent Events (SSE) for streaming (agent → client)
   - WebSocket fallback for bidirectional real-time needs

2. **Standard Event Types (17 core events)**
   - `tool_started`: Agent begins tool execution
   - `tool_arguments`: Streaming tool parameters
   - `tool_ended`: Tool execution complete with result
   - `message_delta`: Partial message content (streaming)
   - `ui_generated`: Dynamic UI component from agent
   - `state_sync`: Shared state update
   - `human_input_required`: Human-in-the-loop trigger

3. **TypeScript Interface Pattern**

   ```typescript
   interface AGUIEvent<T = unknown> {
     type: AGUIEventType;
     timestamp: string;
     threadId: string;
     data: T;
   }
   ```

4. **Required Primitives per Platform**
   - eBatt: 6+ AG-UI primitives (calculation streaming, safety alerts)
   - CoachGrow: Session management, coaching flow events
   - OneSong: Community interaction, faith journey events

## Consequences

### Positive

- Unified agent-frontend contract across all platforms
- Real-time streaming enables responsive UX
- CopilotKit integration provides React components out-of-box

### Negative

- SSE has reconnection complexity vs. WebSocket
- Event schema evolution requires versioning strategy

### Neutral

- Aligns with industry direction (Microsoft Agent Framework, LangGraph support)

## References

- `unified-ag-ui-architecture-spec-v4.1.md` (core specification)
- `unified-ag-ui-infrastructure-patterns.md` (implementation patterns)
- CopilotKit AG-UI: https://www.copilotkit.ai/blog
