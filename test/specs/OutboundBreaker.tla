---- MODULE OutboundBreaker ----
\* Calls to one service key under guarded() and record() in core/outbound.net.ts. Time is in ticks.
EXTENDS Naturals, FiniteSets

CONSTANTS Calls, Failures, Cool, MinGap, MaxWait, Pauses, MaxTime, OpenAtLimit, FailFast, SingleProbe, RefusalFreesProbe, KeepLongestPause, RecheckBreaker, RecheckPause, IgnoreOldResults

\* pause is the longest pause any answer asked for; pausedUntil is what the code keeps of it.
VARIABLES now, next, pausedUntil, fails, openUntil, probing, pause, closedEarly, call

vars == <<now, next, pausedUntil, fails, openUntil, probing, pause, closedEarly, call>>

C == 1..Calls
Max(a, b) == IF a > b THEN a ELSE b
Never == [pc |-> "unsent", breaker |-> "none", probe |-> FALSE, old |-> FALSE, asked |-> 0, start |-> 0, heldUntil |-> 0, sentOpen |-> FALSE, sentPaused |-> FALSE]
Active(c) == call[c].pc \in {"waiting", "calling"}
Sent(c) == call[c].pc \in {"calling", "done"}
Probes == {c \in C: Active(c) /\ call[c].probe}
Breaker == IF openUntil = 0 THEN "closed" ELSE IF now < openUntil THEN "open" ELSE "halfOpen"

TypeOK ==
  /\ now \in 1..MaxTime
  /\ next \in Nat /\ pausedUntil \in Nat /\ fails \in 0..Calls /\ openUntil \in Nat /\ probing \in BOOLEAN /\ pause \in Nat /\ closedEarly \in BOOLEAN
  /\ call \in [C -> [pc: {"unsent", "refused", "waiting", "calling", "done"}, breaker: {"none", "closed", "open", "halfOpen"}, probe: BOOLEAN, old: BOOLEAN, asked: Nat, start: Nat, heldUntil: Nat, sentOpen: BOOLEAN, sentPaused: BOOLEAN]]

Init ==
  /\ now = 1 /\ next = 0 /\ pausedUntil = 0 /\ fails = 0 /\ openUntil = 0 /\ probing = FALSE
  /\ pause = 0 /\ closedEarly = FALSE
  /\ call = [c \in C |-> Never]

\* One pass of the loop in guarded(), which has no await inside: the breaker check, then the slot already held or a
\* new one within MaxWait of asking. A call that needs no more waiting is sent in this step.
Pass(c, awake) ==
  LET was == call[c]
      asked == IF awake THEN was.asked ELSE now
      open == openUntil # 0 /\ ~was.probe /\ (awake => RecheckBreaker)
      probe == was.probe \/ open
      refusedByBreaker == open /\ ((FailFast /\ now < openUntil) \/ (SingleProbe /\ probing))
      keepsSlot == awake /\ (RecheckPause => was.start >= pausedUntil)
      start == IF keepsSlot THEN was.start ELSE Max(now, next)
      sent == keepsSlot \/ start = now
  IN
  /\ IF refusedByBreaker
     THEN /\ call' = [call EXCEPT ![c] = [Never EXCEPT !.pc = "refused"]]
          /\ UNCHANGED <<next, probing>>
     ELSE IF start > asked + MaxWait
     THEN /\ call' = [call EXCEPT ![c] = [Never EXCEPT !.pc = "refused"]]
          /\ probing' = IF probe THEN ~RefusalFreesProbe ELSE probing
          /\ UNCHANGED next
     ELSE /\ call' = [call EXCEPT ![c] = [
               pc |-> IF sent THEN "calling" ELSE "waiting", breaker |-> Breaker, probe |-> probe, old |-> FALSE,
               asked |-> IF sent THEN 0 ELSE asked, start |-> start, heldUntil |-> pause,
               sentOpen |-> sent /\ openUntil # 0 /\ (now < openUntil \/ ~probe), sentPaused |-> sent /\ now < pause]]
          /\ probing' = (probing \/ probe)
          /\ next' = IF keepsSlot THEN next ELSE start + MinGap
  /\ UNCHANGED <<now, pausedUntil, fails, openUntil, pause, closedEarly>>

Ask(c) ==
  /\ call[c].pc = "unsent"
  /\ IF c = 1 THEN TRUE ELSE call[c - 1].pc # "unsent"
  /\ Pass(c, FALSE)

\* sleep() ends.
Wake(c) ==
  /\ call[c].pc = "waiting" /\ now >= call[c].start
  /\ Pass(c, TRUE)

\* A call is old when the breaker opened after it was sent. record() skips the result of an old call.
Counts(c) == ~(IgnoreOldResults /\ call[c].old)
Closes(c) == closedEarly' = (closedEarly \/ now < openUntil) /\ fails' = 0 /\ openUntil' = 0

\* record(): the outcomes "ok", "fail" and "none" (a cancelled call).
End(c, outcome) ==
  LET opens == outcome = "fail" /\ Counts(c) /\ (call[c].probe \/ (IF OpenAtLimit THEN fails + 1 >= Failures ELSE fails + 1 > Failures))
  IN
  /\ call[c].pc = "calling"
  /\ call' = [d \in C |->
       IF d = c THEN [call[d] EXCEPT !.pc = "done", !.old = FALSE]
       ELSE IF opens /\ call[d].pc = "calling" THEN [call[d] EXCEPT !.old = TRUE]
       ELSE call[d]]
  /\ probing' = IF call[c].probe THEN FALSE ELSE probing
  /\ CASE outcome = "none" \/ ~Counts(c) -> UNCHANGED <<fails, openUntil, closedEarly>>
       [] outcome = "ok" /\ Counts(c) -> Closes(c)
       [] outcome = "fail" /\ Counts(c) ->
          /\ fails' = fails + 1
          /\ openUntil' = IF opens THEN now + Cool ELSE openUntil
          /\ UNCHANGED closedEarly
  /\ UNCHANGED <<now, next, pausedUntil, pause>>

\* record() with a time from pauseUntil(): Retry-After or a spent rate limit. The pause of an old call holds too.
EndWithPause(c, ticks) ==
  /\ call[c].pc = "calling"
  /\ call' = [call EXCEPT ![c].pc = "done", ![c].old = FALSE]
  /\ probing' = IF call[c].probe THEN FALSE ELSE probing
  /\ IF Counts(c) THEN Closes(c) ELSE UNCHANGED <<fails, openUntil, closedEarly>>
  /\ next' = IF KeepLongestPause THEN Max(next, now + ticks) ELSE now + ticks
  /\ pausedUntil' = IF KeepLongestPause THEN Max(pausedUntil, now + ticks) ELSE now + ticks
  /\ pause' = Max(pause, now + ticks)
  /\ UNCHANGED now

\* Timers fire on time: time does not pass a call that is due.
Tick ==
  /\ now < MaxTime
  /\ \A c \in C: call[c].pc = "waiting" => call[c].start > now
  /\ now' = now + 1
  /\ UNCHANGED <<next, pausedUntil, fails, openUntil, probing, pause, closedEarly, call>>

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
SpacedStarts == \A c, d \in C: c # d /\ Sent(c) /\ Sent(d) =>
  call[d].start >= call[c].start + MinGap \/ call[c].start >= call[d].start + MinGap
PauseHolds == \A c \in C: Sent(c) => call[c].start >= call[c].heldUntil
\* Until the breaker closes only the probe is sent, after the cool-down.
NothingSentWhileOpen == \A c \in C: ~call[c].sentOpen
NothingSentWhilePaused == \A c \in C: ~call[c].sentPaused
CoolDownHolds == ~closedEarly
====
