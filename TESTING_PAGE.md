# towbotic.com/testing

Live view and chat, manual control, and logs of Towbot. `/admin` and `/testing` share one password.

| | On Towbot's Wi-Fi | Elsewhere |
|---|---|---|
| See everything, read the logs, press STOP | page password | page password |
| Chat, arm, drive by hand | page password | page password and control password |

"On Towbot's Wi-Fi" means that the visitor and the robot reach the internet from the same public address.
Manual control has **no collision guard**.

## Railway variables (backend service)

- `ADMIN_PASSWORD`: at least 4 characters, better a long one: it shows the camera and the contacts. Without it nobody can sign in, also not to `/admin`.
- `CONTROL_PASSWORD`: at least 10 characters, and another one than `ADMIN_PASSWORD`. Without it control works on the Wi-Fi only.
- `ROBOT_KEY`: the `key` in `~/.config/rax/website.json` on the robot.

Set them before the new code goes live. Changing one signs everybody out.

## How it works

The robot opens one connection to this server (`services/website.py` in the towbot repository), so no port at home is open.
`backend/testing/` checks the passwords and passes requests on. Logs are copied to the table `testing_logs`, so they can be read
while the robot is off. Tests: `cd backend && npm test`.

To cut the robot off from the website: `systemctl --user disable --now towbot-website` on the robot.
