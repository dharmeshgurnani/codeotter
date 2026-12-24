---- MODULE WebhookDelivery ----
\* Webhook deliveries of one git server about one pull request: handleWebhook(), routeWebhook() and enqueuePr() in core/queue.ts.
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Requests, Ids, SeenMax, Restarts, CheckSignature, AtomicDedupe, AnswerFirst, ReviewFromQueue

VARIABLES req, seen, forgotten, enqueued, queue, worker, reviewing, restartsLeft

vars == <<req, seen, forgotten, enqueued, queue, worker, reviewing, restartsLeft>>

None == 0
NoId == 0
R == 1..Requests
Seen == {seen[i]: i \in 1..Len(seen)}

TypeOK ==
  /\ req \in [R -> [pc: {"unsent", "secrets", "checked", "routing", "enqueued", "failed", "dropped", "refused", "lost"}, id: 0..Ids, signed: BOOLEAN, answer: {"none", "202", "401"}]]
  /\ Len(seen) <= SeenMax /\ Seen \subseteq 1..Ids
  /\ forgotten \in [1..Ids -> Nat]
  /\ enqueued \in [1..Ids -> Nat]
  /\ queue \in 0..Requests
  /\ worker \in 0..Requests
  /\ reviewing \subseteq R

Init ==
  /\ req = [r \in R |-> [pc |-> "unsent", id |-> NoId, signed |-> FALSE, answer |-> "none"]]
  /\ seen = <<>>
  /\ forgotten = [i \in 1..Ids |-> 0]
  /\ enqueued = [i \in 1..Ids |-> 0]
  /\ queue = None
  /\ worker = None
  /\ reviewing = {}
  /\ restartsLeft = Restarts

\* A POST arrives and handleWebhook() waits for webhookSecrets(). The id may repeat an earlier one or be missing.
Post(r) ==
  /\ req[r].pc = "unsent"
  /\ IF r = 1 THEN TRUE ELSE req[r - 1].pc # "unsent"
  /\ \E id \in 0..Ids, signed \in BOOLEAN: req' = [req EXCEPT ![r].pc = "secrets", ![r].id = id, ![r].signed = signed]
  /\ UNCHANGED <<seen, forgotten, enqueued, queue, worker, reviewing, restartsLeft>>

\* remember(): add the id, then drop the oldest one above the limit.
Remember(id) ==
  IF id = NoId \/ id \in Seen
  THEN UNCHANGED <<seen, forgotten>>
  ELSE LET s == Append(seen, id) IN
    IF Len(s) > SeenMax
    THEN seen' = Tail(s) /\ forgotten' = [forgotten EXCEPT ![Head(s)] = @ + 1]
    ELSE seen' = s /\ UNCHANGED forgotten

Answer == IF AnswerFirst THEN "202" ELSE "none"

\* handleWebhook() after webhookSecrets(): signature, remember(), the start of routeWebhook() and the reply have no await between them.
Handle(r) ==
  /\ req[r].pc = "secrets"
  /\ IF CheckSignature /\ ~req[r].signed
     THEN /\ req' = [req EXCEPT ![r].pc = "refused", ![r].answer = "401"]
          /\ UNCHANGED <<seen, forgotten>>
     ELSE IF req[r].id \in Seen
     THEN /\ req' = [req EXCEPT ![r].pc = "dropped", ![r].answer = "202"]
          /\ UNCHANGED <<seen, forgotten>>
     ELSE IF AtomicDedupe
     THEN /\ req' = [req EXCEPT ![r].pc = "routing", ![r].answer = Answer]
          /\ Remember(req[r].id)
     ELSE /\ req' = [req EXCEPT ![r].pc = "checked"]
          /\ UNCHANGED <<seen, forgotten>>
  /\ UNCHANGED <<enqueued, queue, worker, reviewing, restartsLeft>>

\* Mutant only (AtomicDedupe = FALSE): an await between looking the id up and adding it.
RememberLater(r) ==
  /\ req[r].pc = "checked"
  /\ req' = [req EXCEPT ![r].pc = "routing", ![r].answer = Answer]
  /\ Remember(req[r].id)
  /\ UNCHANGED <<enqueued, queue, worker, reviewing, restartsLeft>>

\* routeWebhook() after `await repos()`: enqueuePr() puts the pull request in PR_QUEUE.
Route(r) ==
  /\ req[r].pc = "routing"
  /\ req' = [req EXCEPT ![r].pc = "enqueued"]
  /\ enqueued' = IF req[r].id = NoId THEN enqueued ELSE [enqueued EXCEPT ![req[r].id] = @ + 1]
  /\ IF ReviewFromQueue
     THEN queue' = r /\ UNCHANGED reviewing
     ELSE reviewing' = reviewing \cup {r} /\ UNCHANGED queue
  /\ UNCHANGED <<seen, forgotten, worker, restartsLeft>>

\* repos() or a settings read throws: handleWebhook() only logs it.
RouteFails(r) ==
  /\ req[r].pc = "routing"
  /\ req' = [req EXCEPT ![r].pc = "failed"]
  /\ UNCHANGED <<seen, forgotten, enqueued, queue, worker, reviewing, restartsLeft>>

\* Mutant only (AnswerFirst = FALSE): the reply waits for routeWebhook().
AnswerLater(r) ==
  /\ req[r].pc \in {"enqueued", "failed"} /\ req[r].answer = "none"
  /\ req' = [req EXCEPT ![r].answer = "202"]
  /\ UNCHANGED <<seen, forgotten, enqueued, queue, worker, reviewing, restartsLeft>>

\* drainPrQueue(): one pull request at a time (prDraining).
Take ==
  /\ worker = None /\ queue # None
  /\ worker' = queue
  /\ reviewing' = reviewing \cup {queue}
  /\ queue' = None
  /\ UNCHANGED <<req, seen, forgotten, enqueued, restartsLeft>>

Finish ==
  /\ \E r \in reviewing: reviewing' = reviewing \ {r} /\ worker' = IF worker = r THEN None ELSE worker
  /\ UNCHANGED <<req, seen, forgotten, enqueued, queue, restartsLeft>>

\* SEEN_DELIVERIES, PR_QUEUE and every running handler live in memory only.
Restart ==
  /\ restartsLeft > 0
  /\ restartsLeft' = restartsLeft - 1
  /\ req' = [r \in R |-> IF req[r].pc \in {"secrets", "checked", "routing"} THEN [req[r] EXCEPT !.pc = "lost"] ELSE req[r]]
  /\ seen' = <<>>
  /\ forgotten' = [i \in 1..Ids |-> forgotten[i] + IF i \in Seen THEN 1 ELSE 0]
  /\ queue' = None /\ worker' = None /\ reviewing' = {}
  /\ UNCHANGED enqueued

Next ==
  \/ \E r \in R: Post(r) \/ Handle(r) \/ RememberLater(r) \/ Route(r) \/ RouteFails(r) \/ AnswerLater(r)
  \/ Take \/ Finish \/ Restart

Spec == Init /\ [][Next]_vars

UnsignedNeverEnqueued == \A r \in R: req[r].pc \in {"routing", "enqueued", "failed", "dropped"} => req[r].signed
RepeatNotEnqueued == \A i \in 1..Ids: enqueued[i] <= 1 + forgotten[i]
AnsweredBeforeReview == \A r \in reviewing: req[r].answer = "202"
OnlyQueueReviews == reviewing \subseteq {worker}

\* Stronger than the code: see the two "Finding" configs.
RepeatNeverEnqueued == \A i \in 1..Ids: enqueued[i] <= 1
DroppedWasRouted == \A r \in R: req[r].pc = "dropped" => \E q \in R \ {r}: req[q].id = req[r].id /\ req[q].pc \in {"routing", "enqueued"}
====
