---- MODULE OutboundBreaker ----
\* Calls to one service key under guarded() and record() in core/outbound.net.ts. Time is in ticks.
EXTENDS Naturals, FiniteSets

CONSTANTS Calls, Failures, Cool, MinGap, MaxWait, Pauses, MaxTime, OpenAtLimit, FailFast, SingleProbe, RefusalFreesProbe, KeepLongestPause

VARIABLES now, next, fails, openUntil, probing, pause, call

vars == <<now, next, fails, openUntil, probing, pause, call>>

C == 1..Calls
Max(a, b) == IF a > b THEN a ELSE b
Never == [pc |-> "unsent", breaker |-> "none", probe |-> FALSE, start |-> 0, heldUntil |-> 0, sentOpen |-> FALSE, sentPaused |-> FALSE]
Active(c) == call[c].pc \in {"waiting", "calling"}
Sent(c) == call[c].pc \in {"calling", "done"}
Probes == {c \in C: Active(c) /\ call[c].probe}
Breaker == IF openUntil = 0 THEN "closed" ELSE IF now < openUntil THEN "open" ELSE "halfOpen"

TypeOK ==
  /\ now \in 1..MaxTime
  /\ next \in Nat /\ fails \in 0..Calls /\ openUntil \in Nat /\ probing \in BOOLEAN /\ pause \in Nat
  /\ call \in [C -> [pc: {"unsent", "refused", "waiting", "calling", "done"}, breaker: {"none", "closed", "open", "halfOpen"}, probe: BOOLEAN, start: Nat, heldUntil: Nat, sentOpen: BOOLEAN, sentPaused: BOOLEAN]]

Init ==
  /\ now = 1 /\ next = 0 /\ fails = 0 /\ openUntil = 0 /\ probing = FALSE
  /\ pause = 0
  /\ call = [c \in C |-> Never]

\* guarded() up to its first await: the breaker check, the maxWaitMs check and the reserved slot are one step.
\* Without a wait, call() runs in this step too.
Ask(c) ==
  LET open == openUntil # 0
      refusedByBreaker == open /\ ((FailFast /\ now < openUntil) \/ (SingleProbe /\ probing))
      start == Max(now, next)
      admitted == [Never EXCEPT !.breaker = Breaker, !.probe = open, !.start = start, !.heldUntil = pause]
  IN
  /\ call[c].pc = "unsent"
  /\ IF c = 1 THEN TRUE ELSE call[c - 1].pc # "unsent"
  /\ IF refusedByBreaker
     THEN /\ call' = [call EXCEPT ![c].pc = "refused"]
          /\ UNCHANGED <<next, probing>>
     ELSE IF start - now > MaxWait
     THEN /\ call' = [call EXCEPT ![c].pc = "refused"]
          /\ probing' = IF open THEN ~RefusalFreesProbe ELSE probing
          /\ UNCHANGED next
     ELSE /\ call' = [call EXCEPT ![c] = [admitted EXCEPT !.pc = IF start > now THEN "waiting" ELSE "calling"]]
          /\ probing' = (probing \/ open)
          /\ next' = start + MinGap
  /\ UNCHANGED <<now, fails, openUntil, pause>>

\* sleep() ends and call() runs. The breaker and s.next are not read again.
Wake(c) ==
  /\ call[c].pc = "waiting" /\ now >= call[c].start
  /\ call' = [call EXCEPT ![c].pc = "calling", ![c].sentOpen = (now < openUntil), ![c].sentPaused = (now < pause)]
  /\ UNCHANGED <<now, next, fails, openUntil, probing, pause>>

\* record(): the outcomes "ok", "fail" and "none" (a cancelled call).
End(c, outcome) ==
  /\ call[c].pc = "calling"
  /\ call' = [call EXCEPT ![c].pc = "done"]
  /\ probing' = IF call[c].probe THEN FALSE ELSE probing
  /\ CASE outcome = "none" -> UNCHANGED <<fails, openUntil>>
       [] outcome = "ok" -> fails' = 0 /\ openUntil' = 0
       [] outcome = "fail" ->
          /\ fails' = fails + 1
          /\ openUntil' = IF call[c].probe \/ (IF OpenAtLimit THEN fails + 1 >= Failures ELSE fails + 1 > Failures) THEN now + Cool ELSE openUntil
  /\ UNCHANGED <<now, next, pause>>

\* record() with a time from pauseUntil(): Retry-After or a spent rate limit.
EndWithPause(c, ticks) ==
  /\ call[c].pc = "calling"
  /\ call' = [call EXCEPT ![c].pc = "done"]
  /\ probing' = IF call[c].probe THEN FALSE ELSE probing
  /\ fails' = 0 /\ openUntil' = 0
  /\ next' = IF KeepLongestPause THEN Max(next, now + ticks) ELSE now + ticks
  /\ pause' = Max(pause, now + ticks)
  /\ UNCHANGED now

\* Timers fire on time: time does not pass a call that is due.
Tick ==
  /\ now < MaxTime
  /\ \A c \in C: call[c].pc = "waiting" => call[c].start > now
  /\ now' = now + 1
  /\ UNCHANGED <<next, fails, openUntil, probing, pause, call>>

Next ==
  \/ Tick
  \/ \E c \in C:
     \/ Ask(c) \/ Wake(c)
     \/ \E o \in {"ok", "fail", "none"}: End(c, o)
     \/ \E t \in Pauses: EndWithPause(c, t)

Spec == Init /\ [][Next]_vars

OpensAtLimit == fails >= Failures => openUntil # 0
OpenAdmitsNothing == \A c \in C: call[c].breaker # "open"
OneProbe == Cardinality(Probes) <= 1
ProbeSlotIsFreed == probing <=> Probes # {}
SpacedStarts == \A c, d \in C: c < d /\ Sent(c) /\ Sent(d) /\ call[c].start > 0 /\ call[d].start > 0 => call[d].start >= call[c].start + MinGap
PauseHolds == \A c \in C: Sent(c) => call[c].start >= call[c].heldUntil

\* Stronger than the code: see the two "Finding" configs.
NothingSentWhileOpen == \A c \in C: ~call[c].sentOpen
NothingSentWhilePaused == \A c \in C: ~call[c].sentPaused
====
