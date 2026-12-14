# Fit-out 4D Sim

**Try it in your browser: https://wallacealimary-lgtm.github.io/fitout-4d-sim/**

A 4D simulation of a hospital fit-out. Crews from nine trades work room by room through Riverside Community Hospital, a fictional three-storey hospital: they put up the stud walls, board, tape, ceiling, paint, lay vinyl, second fix and clean, walking the corridors and stairs between rooms.

You can:

- play the whole fit-out, from 4 Aug 2027 to handover in Jan 2028, at an hour, a day or a week per second, or scrub to any date
- watch the walls go up: metal studs, then plasterboard, then jointing, then paint
- colour rooms by **stage** (which trade is in each room, and which are waiting for the next trade) or by **finishes**
- follow the **flowline (line of balance)** chart, with a band for each trade working through each zone
- **change the number of gangs** in any trade and watch the programme replan in about half a second, with the new handover date against the baseline
- switch zones to open on the programme dates or **as soon as crews can take them**. In that mode boarding is the bottleneck: two more boarding gangs bring handover forward about two weeks, and cutting flooring to one gang costs over a month
- hover a room or a crew for details

How it works, briefly:

- Each room goes through the trades in order. A trade can start a room once the trade before it has finished there, after any drying or curing time, and once no other trade is in the room.
- Crews pick the next ready room in zone order, nearest first. They walk there along flow fields on a 0.5 m grid of the floor plan, using the stairs between levels.
- Durations are quantity divided by productivity: wall area for the walling trades, floor area for ceilings and floors. Crews work 08:00 to 16:30, Monday to Friday.
- The whole programme is planned up front (2,340 tasks), so you can jump to any moment.

Built with [Claude Code](https://claude.com/claude-code), just for fun. The productivity rates are typical figures, not calibrated: it is for exploring ideas, not for planning a real job.

The hospital evacuation sim that uses the same building is at https://wallacealimary-lgtm.github.io/hospital-evacuation-sim/.

## Run it locally

It is plain HTML and JavaScript with no build step. Serve the folder with any static web server, for example:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` straight from disk won't work, because browsers block module imports from `file://`.

The headless test plans the whole fit-out in Node and prints the dates by trade and zone:

```bash
node test_fitout.mjs
```

## Files

- `index.html`, `fitout-app.js`: the viewer (3D, stage key, gang controls, flowline chart)
- `engine/fitout.js`: the fit-out planner (trades, crews, calendar, routing)
- `engine/grid.js`, `engine/furniture.js`: the floor grid and flow fields
- `buildings/RCH.building.json`: the hospital's walls, doors, rooms and stairs
- `vendor/`: three.js 0.170
