# Project page

Static page for the planner-RSI project: https://edwardwang66.github.io/planner-rsi-g1/ . No build step.

- `index.html`: the page text and the markup of the five demos in the "Try it" section.
- `robot3d.js`, `robot3d.css`: demo 1, the 3D replay (three.js 0.160 from jsDelivr), which runs forward kinematics on the logged joint angles.
- `demos.js`: demos 2 to 5: the 2D replay of logged attempts, the playground with a simplified planner, the regime explorer and the gate calculator. `demos.css`: the shared styles of all five demos and the styles of demos 2 to 5 (`robot3d.css`, linked after it, adds the 3D rules).
- `assets/`: figures copied from the project outputs, and the final report PDF.
- `data/replays/`: logged physics attempts, one file per world (5 Hz pose tracks, selections, outcomes).
- `data/options.json`: the 15 options with their nominal paths and up to eight distinct measured executions each, spread over the pool, at friction 1.2 and 0.3.
- `data/regimes.json`: evaluator pass rates (no physics; 120 three-goal worlds x 2 draws = 240 rollouts per value, the two obstacle conditions on their own 120 worlds) of 40 random 9-of-15 option libraries under 18 of the tested conditions, with split-half reliabilities and the study's library ranks.
- `data/robot/`: the Unitree G1 model, decimated to about 52,000 triangles, with its kinematic chain. It comes from Unitree's `unitree_sim_isaaclab_usds` dataset under the Apache License 2.0; see `NOTICE.txt`.
- `data/motion/`: logged pelvis pose and 33 joint angles at 20 Hz (int16) for 12 attempts in four worlds, with `index.json` (runs, hold times, file sizes).
- `LICENSE`: MIT for the code, CC BY 4.0 for text, figures and data.
- `NOTICE.txt` and `LICENSES/Apache-2.0.txt`: the third-party notice for the Unitree model and three.js, and the Apache License text.

The data files are exported from the experiment logs by three scripts kept with the experiments
(`site_export_replays.py`, `site_export_demo_data.py` and `site_export_robot3d.py`).

The planner in demo 3 ("Drive the robot with your own option library") is a simplified one written for the page.
It is not the controller or the evaluator behind the reported numbers, and its pass rates are not results of the study.

Licence (see `LICENSE`): the code (`demos.js`, `robot3d.js`, the CSS and the page's HTML/JS) is under the MIT License;
the text, figures, report PDF and data are under CC BY 4.0. The Unitree model in `data/robot/` and the robot renders in
`assets/` stay under the Apache License 2.0 (see `NOTICE.txt`).

Questions and corrections: open an issue at https://github.com/Edwardwang66/planner-rsi-g1/issues .

Preview locally:

```
python -m http.server 8765 --directory site
```
