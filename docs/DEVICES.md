# Smart home

No smart home? Turn on **Sim home** in the tray, under Devices. It is a pretend living room with a lamp, a fan, an AC and a TV.

Real devices work over your home network only: Philips Hue, Home Assistant, Shelly, Tasmota, or any plain HTTP device.

1. **Find it.** Turn on "Look for real devices on my network" in the tray, then say *"look for devices"* and *"add the second one as kitchen lamp"*. A confirm sheet shows the exact LAN address. A Hue bridge asks you to press its button first. Or add an entry to `%APPDATA%\couch\devices.json` by hand.
2. **Set the adapter.** Swapping a Sim home device for a real one is one field: change `"adapter": "sim"` to `"hue"`, `"homeassistant"`, `"shelly"`, `"tasmota"` or `"generic-http"`, and fill in `config`. For example, the lamp on a generic HTTP plug:

   ```json
   {
     "id": "lamp", "name": "lamp", "aliases": ["floor lamp"], "room": "living room", "kind": "light",
     "adapter": "generic-http",
     "config": {
       "host": "192.168.1.40",
       "commands": {
         "power": { "method": "GET", "path": "/relay?on={value}" },
         "brightness": { "method": "POST", "path": "/dim", "body": { "level": "{value}" } }
       },
       "state": { "path": "/status", "fields": { "power": "on", "brightness": "level" } }
     },
     "capabilities": ["power", "brightness"]
   }
   ```

   Home Assistant entries need `"host"`, `"entity"` (like `light.kitchen`) and `"token"` (a long-lived access token, kept in this local file).
3. **Say it.** *"Turn on the lamp."* He walks to the lamp's tile, presses the button, reads the state back, and tells you if it didn't take.
