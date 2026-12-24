---- MODULE WebhookDelivery ----
\* Webhook deliveries of one git server about one pull request: handleWebhook(), routeWebhook(), saveDelivery(), loadDeliveries() and enqueuePr() in core/queue.ts.
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Requests, Ids, SeenMax, Restarts, CheckSignature, AtomicDedupe, AnswerFirst, ReviewFromQueue, ForgetFailed, SaveIds

VARIABLES req, seen, saved, forgotten, unsaved, enqueued, queue, worker, reviewing, restartsLeft

vars == <<req, seen, saved, forgotten, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

None == 0
NoId == 0
R == 1..Requests
Seen == {seen[i]: i \in 1..Len(seen)}

TypeOK ==
  /\ req \in [R -> [pc: {"unsent", "secrets", "checked", "routing", "enqueued", "done", "notSaved", "failed", "dropped", "refused", "lost"}, id: 0..Ids, signed: BOOLEAN, answer: {"none", "202", "401"}]]
  /\ Len(seen) <= SeenMax /\ Seen \subseteq 1..Ids
  /\ saved \subseteq 1..Ids
  /\ forgotten \in [1..Ids -> Nat]
  /\ unsaved \in [1..Ids -> Nat]
  /\ enqueued \in [1..Ids -> Nat]
  /\ queue \in 0..Requests
  /\ worker \in 0..Requests
  /\ reviewing \subseteq R

Init ==
  /\ req = [r \in R |-> [pc |-> "unsent", id |-> NoId, signed |-> FALSE, answer |-> "none"]]
  /\ seen = <<>>
  /\ saved = {}
  /\ forgotten = [i \in 1..Ids |-> 0]
  /\ unsaved = [i \in 1..Ids |-> 0]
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
  /\ UNCHANGED <<seen, saved, forgotten, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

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
  /\ UNCHANGED <<saved, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

\* Mutant only (AtomicDedupe = FALSE): an await between looking the id up and adding it.
RememberLater(r) ==
  /\ req[r].pc = "checked"
  /\ req' = [req EXCEPT ![r].pc = "routing", ![r].answer = Answer]
  /\ Remember(req[r].id)
  /\ UNCHANGED <<saved, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

\* routeWebhook() after `await repos()`: enqueuePr() puts the pull request in PR_QUEUE.
Route(r) ==
  /\ req[r].pc = "routing"
  /\ req' = [req EXCEPT ![r].pc = "enqueued"]
  /\ enqueued' = IF req[r].id = NoId THEN enqueued ELSE [enqueued EXCEPT ![req[r].id] = @ + 1]
  /\ IF ReviewFromQueue
     THEN queue' = r /\ UNCHANGED reviewing
     ELSE reviewing' = reviewing \cup {r} /\ UNCHANGED queue
  /\ UNCHANGED <<seen, saved, forgotten, unsaved, worker, restartsLeft>>

\* repos() or a settings read throws: handleWebhook() logs it and forgets the id.
RouteFails(r) ==
  /\ req[r].pc = "routing"
  /\ req' = [req EXCEPT ![r].pc = "failed"]
  /\ seen' = IF ForgetFailed THEN SelectSeq(seen, LAMBDA i: i # req[r].id) ELSE seen
  /\ UNCHANGED <<saved, forgotten, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

\* saveDelivery(), after routeWebhook() settled: the store has the id.
Save(r) ==
  /\ req[r].pc = "enqueued"
  /\ req' = [req EXCEPT ![r].pc = "done"]
  /\ saved' = IF SaveIds /\ req[r].id # NoId THEN saved \cup {req[r].id} ELSE saved
  /\ UNCHANGED <<seen, forgotten, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

\* The store refuses the id: saveDelivery() logs it, memory still has the id.
SaveFails(r) ==
  /\ req[r].pc = "enqueued"
  /\ req' = [req EXCEPT ![r].pc = "notSaved"]
  /\ UNCHANGED <<seen, saved, forgotten, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

\* Mutant only (AnswerFirst = FALSE): the reply waits for routeWebhook().
AnswerLater(r) ==
  /\ req[r].pc \in {"enqueued", "done", "notSaved", "failed"} /\ req[r].answer = "none"
  /\ req' = [req EXCEPT ![r].answer = "202"]
  /\ UNCHANGED <<seen, saved, forgotten, unsaved, enqueued, queue, worker, reviewing, restartsLeft>>

\* drainPrQueue(): one pull request at a time (prDraining).
Take ==
  /\ worker = None /\ queue # None
  /\ worker' = queue
  /\ reviewing' = reviewing \cup {queue}
  /\ queue' = None
  /\ UNCHANGED <<req, seen, saved, forgotten, unsaved, enqueued, restartsLeft>>

Finish ==
  /\ \E r \in reviewing: reviewing' = reviewing \ {r} /\ worker' = IF worker = r THEN None ELSE worker
  /\ UNCHANGED <<req, seen, saved, forgotten, unsaved, enqueued, queue, restartsLeft>>

\* PR_QUEUE and every running handler live in memory only. SEEN_DELIVERIES comes back from the store: loadDeliveries().
Restart ==
  /\ restartsLeft > 0
  /\ restartsLeft' = restartsLeft - 1
  /\ req' = [r \in R |-> IF req[r].pc \in {"secrets", "checked", "routing", "enqueued"} THEN [req[r] EXCEPT !.pc = "lost"] ELSE req[r]]
  /\ seen' = SelectSeq(seen, LAMBDA i: i \in saved)
  /\ unsaved' = [i \in 1..Ids |-> unsaved[i] + IF i \in Seen \ saved /\ ~\E r \in R: req[r].id = i /\ req[r].pc = "done" THEN 1 ELSE 0]
  /\ queue' = None /\ worker' = None /\ reviewing' = {}
  /\ UNCHANGED <<saved, forgotten, enqueued>>

Next ==
  \/ \E r \in R: Post(r) \/ Handle(r) \/ RememberLater(r) \/ Route(r) \/ RouteFails(r) \/ Save(r) \/ SaveFails(r) \/ AnswerLater(r)
  \/ Take \/ Finish \/ Restart

Spec == Init /\ [][Next]_vars

UnsignedNeverEnqueued == \A r \in R: req[r].pc \in {"routing", "enqueued", "done", "notSaved", "failed", "dropped"} => req[r].signed
AnsweredBeforeReview == \A r \in reviewing: req[r].answer = "202"
OnlyQueueReviews == reviewing \subseteq {worker}

\* forgotten counts the times SeenMax pushed the id out. unsaved counts the restarts that came before the store had it.
RepeatNotEnqueued == \A i \in 1..Ids: enqueued[i] <= 1 + forgotten[i] + unsaved[i]
\* The same with room for every id: only a restart before the save lets an id in again.
RepeatNeverEnqueued == \A i \in 1..Ids: enqueued[i] <= 1 + unsaved[i]
\* handleWebhook() drops a delivery only when its id is remembered, so a dropped one was routed or is being routed.
RememberedWasRouted == \A i \in Seen: \E q \in R: req[q].id = i /\ req[q].pc \in {"routing", "enqueued", "done", "notSaved"}
====
