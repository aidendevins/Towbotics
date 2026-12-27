# towbotic.com/testing

Live view and chat, manual control, and logs of Towbot. `/admin` and `/testing` share one password.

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

To cut the robot off from the website: `systemctl --user disable --now towbot-website` on the robot.
