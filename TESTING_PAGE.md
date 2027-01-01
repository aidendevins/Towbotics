# towbotic.com/testing

Live view and chat, manual control, logs, and what Towbot knows how to do. `/admin` and `/testing` share one password.

| | On Towbot's Wi-Fi | Elsewhere |
|---|---|---|
| See everything, read the logs, press STOP | page password | page password |
| Chat and arm | page password | page password and remote password, while somebody supervises; or control password |
| Drive by hand, make Towbot forget a lesson | page password | page password and control password |
| Take over: all of it, and the other devices can only press STOP | page password, once Towbot was armed on another device | page password and remote password, once Towbot was armed on its Wi-Fi |

"On Towbot's Wi-Fi" means that the visitor and the robot reach the internet from the same public address.
Manual control has **no collision guard**.

"Somebody supervises" means that a page on Towbot's Wi-Fi is open in front and its user has pressed "I'm supervising" under Live. The page repeats that
every 7 seconds. 25 seconds without it, and the chat is locked elsewhere. A task that Towbot has begun goes on then; STOP works from everywhere.

**Taking over.** When somebody arms Towbot in the chat on this page on its Wi-Fi, another device of theirs can press "Take over", from anywhere. It then may do
everything, arming again and driving by hand too, and nobody else may do anything but STOP. It lasts while the page that armed Towbot stays connected from
that Wi-Fi: in a background tab is fine, a closed page or a sleeping laptop ends it after about 12 seconds. So do STOP, Disarm and "Take it back" there,
12 hours, and a robot that was away for more than a minute. Then it has to be armed there again. A task that Towbot has begun goes on; driving by hand ends.
Arming on the robot's own address (port 8770) doesn't count, because this server doesn't see it. See `grant` and `boss` in `backend/testing/robot.js`.

## Passwords

Nothing has to be set in Railway. These variables of the backend service change how it works, without new code:

- `ADMIN_PASSWORD`: replaces the built-in page password, which anybody who can read this code knows.
- `CONTROL_PASSWORD`: at least 10 characters, and another one than the page password. Without it control works on the Wi-Fi only.
- `REMOTE_PASSWORD`: replaces the built-in password for the chat from elsewhere, which anybody who can read this code knows.
- `ROBOT_KEY`: replaces `backend/testing/robot-key.json`, the fingerprint of the key in `~/.config/rax/website.json` on the robot.

Changing one signs everybody out. Without `ROBOT_KEY` a restart of the server does too.

## How it works

The robot opens one connection to this server (`services/website.py` in the towbot repository), so no port at home is open.
`backend/testing/` checks the passwords and passes requests on. Logs are copied to the table `testing_logs`, so they can be read
while the robot is off. Tests: `cd backend && npm test`.

The Live tab is the robot's own page. Its Live view switches between what the LiDAR sees now and the SLAM map
(`rax/services/dashboard/static/live.mjs` in the towbot repository). Only the placeholder for a robot that is off is made here.

The Memory tab shows the general memory: the general tasks, general skills and general primitives that Towbot can use again in any room, once they have
worked on the robot (`services/memory.py` in the towbot repository). Tasks are built from skills, and skills from primitives. What it knows about one room is in the Environments tab. The robot works this out by itself and sends it, so nothing here has to be edited when it learns something. Single runs aren't
shown. The primitives are the moves that its programmers gave it, so their numbers say how often they were used, not what it learned. A skill that
Towbot has saved itself is drawn from one of its real runs. A piece of the main library shows an example drawing, and the card says so.
A last section, "What holds everywhere", appears once people have taught Towbot something that is true in every room.
"Learned from failure" appears once something went wrong and Towbot has said why: the likely cause, and what it does differently next time, or what helped
(`services/failures.py`). Each can be forgotten like a lesson. The robot sends only its own words, never what a person said.

**Lessons.** When Towbot gets stuck or asks something, it keeps the answer, so that it doesn't have to ask again (`services/lessons.py` in the towbot
repository). Those for one room are in the Environments tab, under "Skills for this room". "Forget this" beside a lesson asks once, and then has the robot
forget it: `POST /api/testing/lessons/<id>/forget` goes to the robot like a request of its own pages, with the same permission. So the button is there only
while Towbot is online and control is unlocked (on its Wi-Fi, or with the control password under Live). The robot sends no answer that is still in
the person's own words, only what Towbot made of it. An older robot sends no lessons, so there is nothing to forget then.

The Environments tab shows one map for each place: made clean with the objects in it, raw, in 3D, and with the quick and the full 3D scan if there was one.
In the clean view, a click on a room opens what people taught Towbot there and the notes that it made. The robot sends the names and notes of its rooms, and for each map some
spots that are in each room (`services/room_maps.py`). `divide()` in `frontend/src/space.js` gives every piece of floor to the nearest of them, so in an
open floor plan the border between two rooms is only about right. No pictures of the camera are ever sent.
Towbot makes a new SLAM map each time it is switched on. It recognises a place by the walls (`services/same_place.py`) and layers all runs there onto one map
(`services/whole_map.py`): what a later run saw counts, elsewhere the earlier ones do. The single runs stay behind "Show the single runs". One that went wrong can
be left out there; the robot then makes the map again without it. Giving two places the same name shows them as one, but doesn't layer their maps.
Names of environments and objects that people enter there stay on the website; the robot doesn't get them.
The cost of an environment is the tokens of the chats in that time, times the list prices in `frontend/src/prices.js`. Change them there.
The robot keeps them (`services/environments.py`, the last 40; what older ones saw stays in the map of the place) and sends new and changed ones every 5 minutes. Here the last 60 stay in the
table `testing_environments`, also when the robot no longer has them. They are floor plans of the home, so the note on privacy below counts
for them too. `frontend/src/space.js` is a copy from the towbot repository.

What the Memory tab shows, and the notes and lessons of the rooms, are kept in the tables `testing_memory` and `testing_films`, so they can be read while the robot is off. A list is always replaced as a
whole, so what is no longer true goes away here too. **Anybody with the page password can see the maps, the names and notes of the rooms, and the lessons.** The
built-in password is in this public repository, so set `ADMIN_PASSWORD` on the server to keep them private.

To cut the robot off from the website: `systemctl --user disable --now towbot-website` on the robot.
