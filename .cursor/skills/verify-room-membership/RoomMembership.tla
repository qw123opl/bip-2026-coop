---- MODULE RoomMembership ----
\* One room in server/src/server.ts.
\* Join is handleJoin when the resume token matches nobody.
\* Disconnect is the socket close path that calls scheduleRemove.
\* Resume is handleJoin when findByToken hits, which calls cancelRemove.
\* Expire is that timer's callback calling removePlayer.
\* A player in `pending` still occupies a seat. Expire is the only action that drops the seat.
\* Overflow = TRUE deletes the `room.players.size >= MAX_PLAYERS` reject. It is the broken variant.

EXTENDS Integers, FiniteSets

CONSTANTS MaxPlayers, Overflow

ASSUME MaxPlayers \in Nat \ {0}
ASSUME Overflow \in BOOLEAN

Players == 1..(MaxPlayers + 1)

VARIABLES members, pending

vars == <<members, pending>>

TypeOK ==
    /\ members \subseteq Players
    /\ pending \subseteq members

Init ==
    /\ members = {}
    /\ pending = {}

Join(p) ==
    /\ p \notin members
    /\ \/ Cardinality(members) < MaxPlayers
       \/ Overflow
    /\ members' = members \cup {p}
    /\ UNCHANGED pending

Disconnect(p) ==
    /\ p \in members \ pending
    /\ pending' = pending \cup {p}
    /\ UNCHANGED members

Resume(p) ==
    /\ p \in pending
    /\ pending' = pending \ {p}
    /\ UNCHANGED members

Expire(p) ==
    /\ p \in pending
    /\ pending' = pending \ {p}
    /\ members' = members \ {p}

Next ==
    \/ \E p \in Players : Join(p)
    \/ \E p \in Players : Disconnect(p)
    \/ \E p \in Players : Resume(p)
    \/ \E p \in Players : Expire(p)

Spec == Init /\ [][Next]_vars

SeatCap == Cardinality(members) <= MaxPlayers

PendingSeated == pending \subseteq members

====
