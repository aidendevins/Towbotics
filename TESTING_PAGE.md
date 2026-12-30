# towbotic.com/testing

Live view and chat, manual control, logs, and what Towbot knows how to do. `/admin` and `/testing` share one password.

| | On Towbot's Wi-Fi | Elsewhere |
|---|---|---|
| See everything, read the logs, press STOP | page password | page password |
| Chat, arm, drive by hand | page password | page password and control password |

"On Towbot's Wi-Fi" means that the visitor and the robot reach the internet from the same public address.
Manual control has **no collision guard**.

## Passwords

Nothing has to be set in Railway. These variables of the backend service change how it works, without new code:

- `ADMIN_PASSWORD`: replaces the built-in page password, which anybody who can read this code knows.
- `CONTROL_PASSWORD`: at least 10 characters, and another one than the page password. Without it control works on the Wi-Fi only.
- `ROBOT_KEY`: replaces `backend/testing/robot-key.json`, the fingerprint of the key in `~/.config/rax/website.json` on the robot.

Changing one signs everybody out. Without `ROBOT_KEY` a restart of the server does too.

## How it works

The robot opens one connection to this server (`services/website.py` in the towbot repository), so no port at home is open.
`backend/testing/` checks the passwords and passes requests on. Logs are copied to the table `testing_logs`, so they can be read
while the robot is off. Tests: `cd backend && npm test`.

The Live tab is the robot's own page. Its Live view switches between what the LiDAR sees now and the SLAM map
(`rax/services/dashboard/static/live.mjs` in the towbot repository). Only the placeholder for a robot that is off is made here.

The Memory tab has two parts. The robot works both out by itself and sends them, so nothing here has to be edited when it learns something:

- **Skills:** primitives, skills and tasks that Towbot can use again, once they have worked on the robot (`services/memory.py` in the towbot
  repository). Single runs aren't shown. A skill that Towbot has saved itself is drawn from one of its real runs. A piece of the main library
  shows an example drawing, and the card says so.
- **Rooms:** a rough plan of each room that the user has named, drawn from the LiDAR, with obstacles, notes and where Towbot last stood in it
  (`services/room_maps.py`). `frontend/src/RoomPlan.jsx` draws it. No pictures of the camera are ever sent.

The Environments tab shows the SLAM map of each time that Towbot's mapping began: made clean with the objects in it, raw, in 3D, and with the 3D scan if there was one.
Names of environments and objects that people enter there stay on the website; the robot doesn't get them.
The cost of an environment is the tokens of the chats in that time, times the list prices in `frontend/src/prices.js`. Change them there.
The robot keeps them (`services/environments.py`, the last 40) and sends new and changed ones every 5 minutes. Here the last 60 stay in the
table `testing_environments`, also when the robot no longer has them. They are floor plans of the home, so the note on privacy below counts
for them too. `frontend/src/space.js` is a copy from the towbot repository.

What the Memory tab shows is kept in the tables `testing_memory` and `testing_films`, so they can be read while the robot is off. A list is always replaced as a
whole, so what is no longer true goes away here too. **Anybody with the page password can see the names, plans and notes of the rooms.** The
built-in password is in this public repository, so set `ADMIN_PASSWORD` on the server to keep them private.

To cut the robot off from the website: `systemctl --user disable --now towbot-website` on the robot.
