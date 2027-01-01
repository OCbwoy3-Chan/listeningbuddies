---- MODULE EngineTransitions ----
\* Generated from transitions.json. Omit diagnostic events and self-loops.
Edges == {
  [event |-> "join", sources |-> {"ended"}, dest |-> "waiting", lease |-> "invalidate"],
  [event |-> "observe", sources |-> {"waiting", "resolving", "starting", "playing", "retrying", "switching", "unavailable", "interrupted"}, dest |-> "resolving", lease |-> "invalidate"],
  [event |-> "idle", sources |-> {"waiting", "resolving", "starting", "playing", "retrying", "switching", "unavailable", "interrupted"}, dest |-> "waiting", lease |-> "invalidate"],
  [event |-> "select", sources |-> {"resolving"}, dest |-> "starting", lease |-> "acquire"],
  [event |-> "confirmed", sources |-> {"starting", "retrying", "switching"}, dest |-> "playing", lease |-> "keep"],
  [event |-> "retrySource", sources |-> {"starting", "playing", "retrying", "switching"}, dest |-> "retrying", lease |-> "acquire"],
  [event |-> "alternative", sources |-> {"starting", "playing", "retrying", "switching"}, dest |-> "switching", lease |-> "acquire"],
  [event |-> "exhausted", sources |-> {"resolving", "starting", "playing", "retrying", "switching"}, dest |-> "unavailable", lease |-> "invalidate"],
  [event |-> "interrupt", sources |-> {"waiting", "resolving", "starting", "playing", "retrying", "switching", "unavailable", "interrupted"}, dest |-> "interrupted", lease |-> "invalidate"],
  [event |-> "resume", sources |-> {"unavailable", "interrupted"}, dest |-> "resolving", lease |-> "invalidate"],
  [event |-> "reconfigure", sources |-> {"waiting", "resolving", "starting", "playing", "retrying", "switching", "unavailable", "interrupted"}, dest |-> "resolving", lease |-> "invalidate"],
  [event |-> "stop", sources |-> {"waiting", "resolving", "starting", "playing", "retrying", "switching", "unavailable", "interrupted"}, dest |-> "ended", lease |-> "invalidate"]
}
====
