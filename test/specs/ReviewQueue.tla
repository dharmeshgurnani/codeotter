---- MODULE ReviewQueue ----
\* One pull request going through the review queue in core/queue.ts.
EXTENDS Naturals

CONSTANTS Commits, MaxTries, ManualReviews, Restarts, RecordReviewed, Guarded

VARIABLES head, hooks, queue, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, open, scan, fresh, doubleFinal, prunedOpen

side == <<open, scan, fresh, doubleFinal, prunedOpen>>
vars == <<head, hooks, queue, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, side>>

None == 0
Idle == [pc |-> "idle", want |-> None, joined |-> FALSE, again |-> FALSE, seen |-> None]
ScanIdle == [phase |-> "idle", open |-> FALSE, known |-> FALSE]
Exhausted(c) == failed.commit = c /\ failed.tries = MaxTries

TypeOK ==
  /\ head \in 1..Commits
  /\ hooks \subseteq 1..Commits
  /\ queue \in 0..Commits
  /\ run \in 0..Commits
  /\ worker \in [pc: {"idle", "start", "wait"}, want: 0..Commits, joined: BOOLEAN, again: BOOLEAN, seen: 0..Commits]
  /\ recorded \in 0..Commits
  /\ failed \in [commit: 0..Commits, tries: 0..MaxTries]
  /\ reviewed \subseteq 1..Commits
  /\ open \in BOOLEAN
  /\ scan \in [phase: {"idle", "listed"}, open: BOOLEAN, known: BOOLEAN]
  /\ fresh \in BOOLEAN
  /\ doubleFinal \in BOOLEAN
  /\ prunedOpen \in BOOLEAN

Init ==
  /\ head = 1
  /\ hooks = {1}
  /\ queue = None
  /\ run = None
  /\ worker = Idle
  /\ recorded = None
  /\ failed = [commit |-> None, tries |-> 0]
  /\ reviewed = {}
  /\ manualLeft = ManualReviews
  /\ restartsLeft = Restarts
  /\ open = TRUE
  /\ scan = ScanIdle
  /\ fresh = FALSE
  /\ doubleFinal = FALSE
  /\ prunedOpen = FALSE

Push ==
  /\ open
  /\ head < Commits
  /\ head' = head + 1
  /\ hooks' = hooks \cup {head + 1}
  /\ UNCHANGED <<queue, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, side>>

DeliverWebhook ==
  /\ \E c \in hooks: hooks' = hooks \ {c} /\ queue' = c
  /\ UNCHANGED <<head, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, side>>

LoseWebhook ==
  /\ \E c \in hooks: hooks' = hooks \ {c}
  /\ UNCHANGED <<head, queue, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, side>>

Poll ==
  /\ open
  /\ queue # head
  /\ queue' = head
  /\ UNCHANGED <<head, hooks, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, side>>

StartManualReview ==
  /\ run = None
  /\ manualLeft > 0
  /\ run' = head
  /\ manualLeft' = manualLeft - 1
  /\ UNCHANGED <<head, hooks, queue, worker, recorded, failed, reviewed, restartsLeft, side>>

TakeFromQueue ==
  /\ worker.pc = "idle"
  /\ queue # None
  /\ queue' = None
  /\ worker' = IF recorded = queue \/ Exhausted(queue) THEN Idle ELSE [Idle EXCEPT !.pc = "start", !.want = queue, !.seen = IF Guarded THEN None ELSE recorded]
  /\ UNCHANGED <<head, hooks, run, recorded, failed, reviewed, manualLeft, restartsLeft, side>>

StartOrJoin ==
  /\ worker.pc = "start"
  /\ worker' = [worker EXCEPT !.pc = "wait", !.joined = (run # None)]
  /\ run' = IF run = None THEN head ELSE run
  /\ UNCHANGED <<head, hooks, queue, recorded, failed, reviewed, manualLeft, restartsLeft, side>>

ReviewSucceeds ==
  /\ run # None
  /\ run' = None
  /\ reviewed' = reviewed \cup {run}
  /\ IF worker.pc # "wait"
     THEN UNCHANGED <<worker, recorded, failed, fresh>>
     ELSE IF RecordReviewed /\ worker.joined /\ ~worker.again /\ run # worker.want
     THEN /\ worker' = [worker EXCEPT !.pc = "start", !.again = TRUE]
          /\ UNCHANGED <<recorded, failed, fresh>>
     ELSE /\ worker' = Idle
          /\ recorded' = IF RecordReviewed THEN run ELSE worker.want
          /\ failed' = [commit |-> None, tries |-> 0]
          /\ fresh' = TRUE
  /\ UNCHANGED <<head, hooks, queue, manualLeft, restartsLeft, open, scan, doubleFinal, prunedOpen>>

ReviewFails ==
  /\ run # None
  /\ run' = None
  /\ IF worker.pc # "wait"
     THEN UNCHANGED <<worker, failed, recorded>>
     ELSE /\ worker' = Idle
          /\ failed' = [commit |-> worker.want, tries |-> IF failed.commit = worker.want THEN failed.tries + 1 ELSE 1]
          /\ recorded' = IF Guarded THEN recorded ELSE worker.seen
  /\ UNCHANGED <<head, hooks, queue, reviewed, manualLeft, restartsLeft, side>>

Restart ==
  /\ restartsLeft > 0
  /\ restartsLeft' = restartsLeft - 1
  /\ queue' = None
  /\ run' = None
  /\ worker' = Idle
  /\ UNCHANGED <<head, hooks, recorded, failed, reviewed, manualLeft, side>>

Close ==
  /\ open
  /\ open' = FALSE
  /\ UNCHANGED <<head, hooks, queue, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, scan, fresh, doubleFinal, prunedOpen>>

ListOpen ==
  /\ scan.phase = "idle"
  /\ \E o \in (IF open /\ recorded = None THEN BOOLEAN ELSE {open}):
       scan' = [phase |-> "listed", open |-> o, known |-> recorded # None]
  /\ UNCHANGED <<head, hooks, queue, run, worker, recorded, failed, reviewed, manualLeft, restartsLeft, open, fresh, doubleFinal, prunedOpen>>

Stale == ~scan.open /\ recorded # None /\ queue = None /\ (Guarded => scan.known /\ worker.pc = "idle")

Cleanup ==
  /\ scan.phase = "listed"
  /\ scan' = ScanIdle
  /\ IF Stale
     THEN /\ recorded' = None
          /\ failed' = [commit |-> None, tries |-> 0]
          /\ doubleFinal' = (doubleFinal \/ ~fresh)
          /\ fresh' = FALSE
          /\ prunedOpen' = (prunedOpen \/ open)
     ELSE UNCHANGED <<recorded, failed, fresh, doubleFinal, prunedOpen>>
  /\ UNCHANGED <<head, hooks, queue, run, worker, reviewed, manualLeft, restartsLeft, open>>

ReviewEnds == ReviewSucceeds \/ ReviewFails

Next ==
  \/ Push \/ DeliverWebhook \/ LoseWebhook \/ Poll \/ StartManualReview
  \/ TakeFromQueue \/ StartOrJoin \/ ReviewEnds \/ Restart
  \/ Close \/ ListOpen \/ Cleanup

Spec == Init /\ [][Next]_vars /\ WF_vars(Poll) /\ WF_vars(TakeFromQueue) /\ WF_vars(StartOrJoin) /\ WF_vars(ReviewEnds)

RecordedWasReviewed == recorded # None => recorded \in reviewed
HeadNotSkipped == recorded = head => head \in reviewed
FinalPerRecord == ~doubleFinal
PrunedOnlyClosed == ~prunedOpen
HeadIsSettled == <>[](~open \/ recorded = head \/ Exhausted(head))
====
