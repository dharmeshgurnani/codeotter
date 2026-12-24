---- MODULE SandboxCleanup ----
\* One runSandbox() in core/sandbox.ts: its temp tree, its containers, the docker client and the exit of CodeOtter.
EXTENDS Naturals

CONSTANTS Steps, ChildrenSurvive, RemoveOnKill, RemoveTwice, AwaitRemovals, CleanOnExit

VARIABLES pc, step, live, client, container, removal, tree, process, raced

vars == <<pc, step, live, client, container, removal, tree, process, raced>>

Up == process = "up"

TypeOK ==
  /\ pc \in {"idle", "checkout", "next", "running", "cleanup", "done"}
  /\ step \in 0..Steps
  /\ live \in BOOLEAN
  /\ client \in {"none", "alive", "dead"}
  /\ container \in {"none", "creating", "created", "running", "gone"}
  /\ removal \in {"none", "first", "pause", "done"}
  /\ tree \in BOOLEAN
  /\ process \in {"up", "exiting", "exited"}
  /\ raced \in BOOLEAN

Init ==
  /\ pc = "idle" /\ step = 0 /\ live = FALSE /\ client = "none" /\ container = "none"
  /\ removal = "none" /\ tree = FALSE /\ process = "up" /\ raced = FALSE

\* mkdtempSync() and trees.add(base) in one step. The base stays in `trees` until the tree is removed.
MakeTree ==
  /\ Up /\ pc = "idle"
  /\ tree' = TRUE /\ pc' = "checkout"
  /\ UNCHANGED <<step, live, client, container, removal, process, raced>>

\* checkout() works, or it fails, times out or is cancelled and throws.
Checkout ==
  /\ Up /\ pc = "checkout"
  /\ pc' \in {"next", "cleanup"}
  /\ UNCHANGED <<step, live, client, container, removal, tree, process, raced>>

\* live.add(name) and the spawn of `docker run --rm --name` in one step.
StartStep ==
  /\ Up /\ pc = "next"
  /\ step' = step + 1 /\ live' = TRUE /\ client' = "alive" /\ container' = "none" /\ pc' = "running"
  /\ UNCHANGED <<removal, tree, process, raced>>

\* No time left, or exec() sees an aborted signal and spawns nothing.
SkipStep ==
  /\ Up /\ pc = "next"
  /\ pc' = "cleanup"
  /\ UNCHANGED <<step, live, client, container, removal, tree, process, raced>>

\* The docker client and daemon are other processes: they go on when CodeOtter exits.
\* A create or start whose mount source is gone fails, and --rm removes the container.
ClientCreates ==
  /\ client = "alive" /\ container = "none"
  /\ IF tree THEN container' = "creating" /\ UNCHANGED client ELSE client' = "dead" /\ UNCHANGED container
  /\ UNCHANGED <<pc, step, live, removal, tree, process, raced>>

DaemonCreates ==
  /\ container = "creating"
  /\ container' = "created"
  /\ UNCHANGED <<pc, step, live, client, removal, tree, process, raced>>

ClientStarts ==
  /\ client = "alive" /\ container = "created"
  /\ container' = IF tree THEN "running" ELSE "gone"
  /\ UNCHANGED <<pc, step, live, client, removal, tree, process, raced>>

\* The command ends by itself. No fairness: it may run forever.
CommandEnds ==
  /\ container = "running"
  /\ container' = "gone"
  /\ UNCHANGED <<pc, step, live, client, removal, tree, process, raced>>

\* The client closes after its container is gone, or fails before it made one (spawn error, failed pull).
StepEnds ==
  /\ Up /\ pc = "running" /\ client # "none"
  /\ container = "gone" \/ container = "none"
  /\ live' = FALSE /\ client' = "none"
  /\ pc' \in IF container = "gone" /\ step < Steps THEN {"next", "cleanup"} ELSE {"cleanup"}
  /\ UNCHANGED <<step, container, removal, tree, process, raced>>

\* Time-out or cancel: exec() kills the client, onKill() calls removeContainer(), which drops the name from `live` and spawns `docker rm -f`.
Kill ==
  /\ Up /\ pc = "running"
  /\ client' = "dead" /\ live' = FALSE /\ pc' = "cleanup"
  /\ removal' = IF RemoveOnKill THEN "first" ELSE "done"
  /\ UNCHANGED <<step, container, tree, process, raced>>

Removed == IF container \in {"created", "running"} THEN "gone" ELSE container

\* The first `docker rm -f` is its own process, so it can finish after an exit. It finds nothing while the daemon still creates the container.
FirstRemove ==
  /\ removal = "first"
  /\ container' = Removed
  /\ removal' = IF RemoveTwice THEN "pause" ELSE "done"
  /\ UNCHANGED <<pc, step, live, client, tree, process, raced>>

\* The second one, a second later. Assumed: a create that the killed client had sent is over by then.
SecondRemove ==
  /\ Up /\ removal = "pause" /\ container # "creating"
  /\ container' = Removed
  /\ removal' = "done"
  /\ UNCHANGED <<pc, step, live, client, tree, process, raced>>

\* The finally block: await Promise.all(removals), then rmSync(base).
RemoveTree ==
  /\ Up /\ pc = "cleanup"
  /\ AwaitRemovals => removal \in {"none", "done"}
  /\ tree' = FALSE /\ pc' = "done"
  /\ UNCHANGED <<step, live, client, container, removal, process, raced>>

\* SIGINT or SIGTERM, process.exit(), then stopSandboxes(): `docker rm -f` for each name in `live`, then rmSync() for each tree.
\* It blocks Node, not the docker client or the daemon.
\* Child processes outlive Node on a Linux host, and die with it on Windows or when CodeOtter is itself a container.
\* `raced` marks the exits that stopSandboxes() does not cover: the container was not there yet, or its name had already left `live`.
Exit ==
  /\ Up
  /\ process' = "exiting"
  /\ container' = IF CleanOnExit /\ live THEN Removed ELSE container
  /\ \E survive \in ChildrenSurvive:
     /\ client' = IF client = "alive" /\ ~survive THEN "dead" ELSE client
     /\ removal' = IF removal = "first" /\ ~survive THEN "done" ELSE removal
     /\ raced' = \/ client # "none" /\ container \in {"none", "creating"}
                 \/ removal = "first" /\ container # "gone" /\ ~survive
                 \/ removal = "pause" /\ container # "gone"
  /\ UNCHANGED <<pc, step, live, tree>>

ExitRemovesTree ==
  /\ process = "exiting"
  /\ process' = "exited"
  /\ tree' = IF CleanOnExit THEN FALSE ELSE tree
  /\ UNCHANGED <<pc, step, live, client, container, removal, raced>>

Next ==
  \/ MakeTree \/ Checkout \/ StartStep \/ SkipStep \/ StepEnds \/ Kill
  \/ ClientCreates \/ DaemonCreates \/ ClientStarts \/ CommandEnds
  \/ FirstRemove \/ SecondRemove \/ RemoveTree \/ Exit \/ ExitRemovesTree

Fairness ==
  /\ WF_vars(Checkout) /\ WF_vars(StartStep \/ SkipStep) /\ WF_vars(Kill)
  /\ WF_vars(ClientCreates) /\ WF_vars(DaemonCreates) /\ WF_vars(ClientStarts)
  /\ WF_vars(FirstRemove) /\ WF_vars(SecondRemove) /\ WF_vars(RemoveTree) /\ WF_vars(ExitRemovesTree)

Spec == Init /\ [][Next]_vars /\ Fairness

NoContainer == container \in {"none", "gone"}
\* Nothing outside CodeOtter will change the container any more, except its own command ending.
Settled ==
  /\ process = "exited" /\ removal # "first" /\ container # "creating"
  /\ ~(client = "alive" /\ container \in {"none", "created"})

TreeOutlivesContainer == Up /\ ~tree => NoContainer
ContainerIsRemoved == <>[](NoContainer \/ raced)
TreeIsRemoved == <>[](~tree)

\* Stronger than the code: see the "Finding" configs.
NoneRunsAfterExit == Settled => container # "running"
NoneLeftAfterExit == Settled => container # "created"
====
