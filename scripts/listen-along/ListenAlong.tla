---- MODULE ListenAlong ----
EXTENDS Naturals, EngineTransitions
\* One friend, two plays, one collection (the other is an independent instance).
\* A retired output must drain before confirmation from the new logical lease.
\* The poll holds an abstract generation bit, avoiding unbounded counters.
VARIABLES phase, lease, pending, retired, play, alerts, deleted, poll, stopped, mode, ready
vars == <<phase, lease, pending, retired, play, alerts, deleted, poll, stopped, mode, ready>>

Init == /\ phase = "ended" /\ stopped = FALSE /\ play = 0 /\ alerts = 0
        /\ lease = {} /\ pending = "none" /\ retired = FALSE /\ poll = "none" /\ deleted = FALSE
        /\ mode = TRUE /\ ready = FALSE

Apply(e) ==
  /\ phase \in e.sources
  /\ CASE e.event = "join" -> ~stopped
       [] e.event = "observe" -> play < 2
       [] e.event = "confirmed" -> pending = "current" /\ ~retired
       [] e.event \in {"resume","reconfigure"} -> ~deleted /\ play > 0
       [] OTHER -> TRUE
  /\ phase' = e.dest
  /\ play' = IF e.event = "observe" THEN play + 1 ELSE play
  /\ stopped' = (stopped \/ e.event = "stop")
  /\ alerts' = CASE e.event = "observe" -> 0
                 [] e.event = "exhausted" /\ alerts = 0 -> alerts + 1
                 [] OTHER -> alerts
  /\ lease' = CASE e.lease = "acquire" -> {play}
                [] e.lease = "invalidate" -> {}
                [] OTHER -> lease
  /\ pending' = CASE e.lease = "acquire" -> "current"
                  [] e.lease = "invalidate" -> "none"
                  [] e.event = "confirmed" -> "none"
                  [] OTHER -> pending
  /\ retired' = (retired \/ (e.lease # "keep" /\ lease # {}))
  /\ deleted' = IF e.event = "observe" THEN FALSE ELSE deleted
  /\ poll' = IF e.event = "observe" /\ poll = "fresh" THEN "stale" ELSE poll
  /\ UNCHANGED <<mode,ready>>

Delete ==
  /\ phase # "ended"
  /\ phase' = "waiting" /\ deleted' = TRUE /\ lease' = {}
  /\ pending' = "none"
  /\ retired' = (retired \/ lease # {})
  /\ poll' = IF poll = "fresh" THEN "stale" ELSE poll
  /\ UNCHANGED <<play, alerts, stopped, mode, ready>> 

Read == /\ ~deleted /\ poll = "none" /\ poll' = "fresh"
        /\ UNCHANGED <<phase, lease, pending, retired, play, alerts, deleted, stopped, mode, ready>>
Return ==
  /\ poll # "none" /\ poll' = "none"
  /\ deleted' = IF poll = "fresh" THEN FALSE ELSE deleted
  /\ UNCHANGED <<phase, lease, pending, retired, play, alerts, stopped, mode, ready>>
Late ==
  /\ retired /\ retired' = FALSE
  /\ UNCHANGED <<phase, lease, pending, play, alerts, deleted, poll, stopped, mode, ready>>
Toggle ==
  /\ mode' = ~mode
  /\ UNCHANGED <<phase, lease, pending, retired, play, alerts, deleted, poll, stopped, ready>>

\* Once the environment stabilizes and a copy becomes playable, a fair executor
\* resolves, prepares and confirms. Unrestricted runs still check safety.
Available ==
  /\ ~ready /\ phase = "resolving" /\ ready' = TRUE
  /\ UNCHANGED <<phase, lease, pending, retired, play, alerts, deleted, poll, stopped, mode>>
Progress == \E e \in Edges : e.event \in {"select","confirmed"} /\ Apply(e)
Next == Toggle \/ Late \/ Return \/ Read \/ Available \/ Progress
        \/ (~ready /\ (Delete \/ \E e \in Edges : Apply(e)))
Spec == Init /\ [][Next]_vars /\ WF_vars(Progress) /\ WF_vars(Late)
Exclusive == IF phase \in {"playing","starting","retrying","switching"}
             THEN lease = {play} /\ play > 0 ELSE lease = {}
Final == stopped => phase = "ended" /\ lease = {}
NoResurrection == deleted => phase \in {"waiting","interrupted","ended"} /\ poll # "fresh"
Current == pending = "current" => lease # {}
ReleasedBeforePlay == phase = "playing" => ~retired
Once == alerts <= 1
CatchesUp == ready ~> (phase = "playing")
====
