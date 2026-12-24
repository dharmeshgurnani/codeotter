---- MODULE SandboxCleanup ----
\* One runSandbox() in core/sandbox.ts: its temp tree, its containers, the docker client the exit of CodeOtter and its next start.
EXTENDS Naturals

CONSTANTS
  Steps, ChildrenSurvive,
  SlowCreate,      \* the daemon may need longer than the pause at exit to create a container
  RemoveOnKill, RemoveTwice, AwaitRemovals, KeepName,
  CleanOnExit, KillClients, RemoveTwiceOnExit, SweepAtStart, SweepTreesAtStart,
  Crashes          \* CodeOtter may be killed with no exit handler

VARIABLES pc, step, live, client, container, removal, tree, process

vars == <<pc, step, live, client, container, removal, tree, process>>

Up == process = "up"

TypeOK ==
  /\ pc \in {"idle", "checkout", "next", "running", "cleanup", "done"}
  /\ step \in 0..Steps
  /\ live \in BOOLEAN
  /\ client \in {"none", "alive", "dead"}
  /\ container \in {"none", "creating", "created", "running", "gone"}
  /\ removal \in {"none", "first", "pause", "done"}
  /\ tree \in BOOLEAN
  /\ process \in {"up", "exiting", "pause", "cleaned", "exited", "crashed", "restarted"}

Init ==
  /\ pc = "idle" /\ step = 0 /\ live = FALSE /\ client = "none" /\ container = "none"
  /\ removal = "none" /\ tree = FALSE /\ process = "up"

\* mkdtempSync() and trees.add(base) in one step. The base stays in `trees` until the tree is removed.
MakeTree ==
  /\ Up /\ pc = "idle"
  /\ tree' = TRUE /\ pc' = "checkout"
  /\ UNCHANGED <<step, live, client, container, removal, process>>

\* checkout() works, or it fails, times out or is cancelled and throws.
Checkout ==
  /\ Up /\ pc = "checkout"
  /\ pc' \in {"next", "cleanup"}
  /\ UNCHANGED <<step, live, client, container, removal, tree, process>>

\* live.add(name) and the spawn of `docker run --rm --name` in one step.
StartStep ==
  /\ Up /\ pc = "next"
  /\ step' = step + 1 /\ live' = TRUE /\ client' = "alive" /\ container' = "none" /\ pc' = "running"
  /\ UNCHANGED <<removal, tree, process>>

\* No time left, or exec() sees an aborted signal and spawns nothing.
SkipStep ==
  /\ Up /\ pc = "next"
  /\ pc' = "cleanup"
  /\ UNCHANGED <<step, live, client, container, removal, tree, process>>

\* The docker client and daemon are other processes: they go on when CodeOtter exits.
\* A create or start whose mount source is gone fails, and --rm removes the container.
ClientCreates ==
  /\ client = "alive" /\ container = "none"
  /\ IF tree THEN container' = "creating" /\ UNCHANGED client ELSE client' = "dead" /\ UNCHANGED container
  /\ UNCHANGED <<pc, step, live, removal, tree, process>>

DaemonCreates ==
  /\ container = "creating"
  /\ container' = "created"
  /\ UNCHANGED <<pc, step, live, client, removal, tree, process>>

ClientStarts ==
  /\ client = "alive" /\ container = "created"
  /\ container' = IF tree THEN "running" ELSE "gone"
  /\ UNCHANGED <<pc, step, live, client, removal, tree, process>>

\* The command ends by itself. No fairness: it may run forever.
CommandEnds ==
  /\ container = "running"
  /\ container' = "gone"
  /\ UNCHANGED <<pc, step, live, client, removal, tree, process>>

\* The client closes after its container is gone, or fails before it made one (spawn error, failed pull).
StepEnds ==
  /\ Up /\ pc = "running" /\ client # "none"
  /\ container = "gone" \/ container = "none"
  /\ live' = FALSE /\ client' = "none"
  /\ pc' \in IF container = "gone" /\ step < Steps THEN {"next", "cleanup"} ELSE {"cleanup"}
  /\ UNCHANGED <<step, container, removal, tree, process>>

\* Time-out or cancel: exec() kills the client, onKill() calls removeContainer(), which spawns `docker rm -f` and keeps the name in `live` until both removals are over.
Kill ==
  /\ Up /\ pc = "running"
  /\ client' = "dead" /\ live' = (KeepName /\ RemoveOnKill) /\ pc' = "cleanup"
  /\ removal' = IF RemoveOnKill THEN "first" ELSE "done"
  /\ UNCHANGED <<step, container, tree, process>>

Removed == IF container \in {"created", "running"} THEN "gone" ELSE container

\* The first `docker rm -f` is its own process, so it can finish after an exit. It finds nothing while the daemon still creates the container.
FirstRemove ==
  /\ removal = "first"
  /\ container' = Removed
  /\ removal' = IF RemoveTwice THEN "pause" ELSE "done"
  /\ live' = (live /\ (RemoveTwice \/ ~Up))
  /\ UNCHANGED <<pc, step, client, tree, process>>

\* The second one, a second later. Assumed: a create that the killed client had sent is over by then.
SecondRemove ==
  /\ Up /\ removal = "pause" /\ container # "creating"
  /\ container' = Removed
  /\ removal' = "done" /\ live' = FALSE
  /\ UNCHANGED <<pc, step, client, tree, process>>

\* The finally block: await Promise.all(removals), then rmSync(base).
RemoveTree ==
  /\ Up /\ pc = "cleanup"
  /\ AwaitRemovals => removal \in {"none", "done"}
  /\ tree' = FALSE /\ pc' = "done"
  /\ UNCHANGED <<step, live, client, container, removal, process>>

\* SIGINT or SIGTERM, process.exit(), then stopSandboxes(), which blocks Node but not the daemon. It first kills the docker client of each name in `live`.
\* Other child processes outlive Node on a Linux host, and die with it on Windows or when CodeOtter is itself a container.
Exit ==
  /\ Up
  /\ process' = "exiting"
  /\ \E survive \in ChildrenSurvive:
     /\ client' = IF client = "alive" /\ ((CleanOnExit /\ KillClients /\ live) \/ ~survive) THEN "dead" ELSE client
     /\ removal' = IF removal = "first" /\ ~survive THEN "done" ELSE removal
  /\ UNCHANGED <<pc, step, live, container, tree>>

\* `docker rm -f` for each name in `live`, a second one a pause later when the first found nothing, then rmSync() for each tree.
ExitRemoves ==
  /\ process = "exiting"
  /\ process' = IF RemoveTwiceOnExit THEN "pause" ELSE "cleaned"
  /\ container' = IF CleanOnExit /\ live THEN Removed ELSE container
  /\ UNCHANGED <<pc, step, live, client, removal, tree>>

ExitRemovesAgain ==
  /\ process = "pause" /\ (SlowCreate \/ container # "creating")
  /\ process' = "cleaned"
  /\ container' = IF CleanOnExit /\ live THEN Removed ELSE container
  /\ UNCHANGED <<pc, step, live, client, removal, tree>>

ExitRemovesTree ==
  /\ process = "cleaned"
  /\ process' = "exited"
  /\ tree' = IF CleanOnExit THEN FALSE ELSE tree
  /\ UNCHANGED <<pc, step, live, client, container, removal>>

\* SIGKILL or out of memory: no exit handler runs, the docker client and daemon go on.
Crash ==
  /\ Crashes /\ Up
  /\ process' = "crashed"
  /\ UNCHANGED <<pc, step, live, client, container, removal, tree>>

\* CodeOtter starts again and sweepSandboxes() removes the containers that carry its owner label, then the trees named after it. Assumed: every create is over by then.
Restart ==
  /\ process \in {"exited", "crashed"} /\ container # "creating"
  /\ process' = "restarted"
  /\ container' = IF SweepAtStart THEN Removed ELSE container
  /\ tree' = IF SweepTreesAtStart THEN FALSE ELSE tree
  /\ UNCHANGED <<pc, step, live, client, removal>>

Next ==
  \/ MakeTree \/ Checkout \/ StartStep \/ SkipStep \/ StepEnds \/ Kill
  \/ ClientCreates \/ DaemonCreates \/ ClientStarts \/ CommandEnds
  \/ FirstRemove \/ SecondRemove \/ RemoveTree \/ Exit \/ Crash \/ ExitRemoves \/ ExitRemovesAgain \/ ExitRemovesTree \/ Restart

Fairness ==
  /\ WF_vars(Checkout) /\ WF_vars(StartStep \/ SkipStep) /\ WF_vars(Kill)
  /\ WF_vars(ClientCreates) /\ WF_vars(DaemonCreates) /\ WF_vars(ClientStarts)
  /\ WF_vars(FirstRemove) /\ WF_vars(SecondRemove) /\ WF_vars(RemoveTree)
  /\ WF_vars(ExitRemoves) /\ WF_vars(ExitRemovesAgain) /\ WF_vars(ExitRemovesTree) /\ WF_vars(Restart)

Spec == Init /\ [][Next]_vars /\ Fairness

NoContainer == container \in {"none", "gone"}
Exited == process \in {"exited", "restarted"}

TreeOutlivesContainer == Up /\ ~tree => NoContainer
NoneRunsAfterExit == Exited => container # "running"
\* Holds without the next start only while a create is quicker than the pause (SlowCreate = FALSE).
NoneLeftAfterExit == Exited => NoContainer
NoneLeftAfterRestart == process = "restarted" => NoContainer /\ ~tree
ContainerIsRemoved == <>[]NoContainer
TreeIsRemoved == <>[](~tree)
====
