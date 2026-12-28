# Research notes

Read before writing any code, 28 December 2026.

## What exists

- [Dam Destroyer](https://garciamax.github.io/dam-destroyer/), a week old. Nearest to this idea: a voxel concrete dam, tools from hammer to dynamite, water by the virtual pipes method, Three.js, cartoon look. No licence, so nothing was taken, neither code nor look.
- [WebGPU-Ocean](https://github.com/matsuoka-601/WebGPU-Ocean) and Splash by the same author: MLS-MPM particles, about 100,000 on integrated graphics and 300,000 on good cards. Lovely in a box full of water. In a thin layer particles of that size look like jelly.
- Ports of Evan Wallace's WebGL Water: a waving pool surface, not a flood.
- Watershed and shoreline editors on WebGPU: height fields over terrain, no loose bodies.

## Why a hybrid

The flood is 1 to 5 cm deep and 2 m long. A layer three particles thick needs drops of a few millimetres, which is millions of them. An offline render of the same scene used 25 million. A height field spends one cell where that needs a column of particles, but it cannot show a jet. So: height field for the flood, particles for everything in the air, and one shared account of volume.

- G. Stelling, S. Duinmeijer, "A staggered conservative scheme for every Froude number in rapidly varied shallow water flows", 2003.
- N. Chentanez, M. Müller, "Real-time Simulation of Large Bodies of Water with Small Scale Details", 2010.

## What real water does at this size

- No white mist. Drops are few and large, 2 to 6 mm.
- Clear and dark behind the dam, milky brown half a metre later.
- The front is a rounded edge a few millimetres thick and pushes litter ahead of it.
- Water piles up in front of an obstacle and leaves a dry shadow with two slanted waves behind it.
- An empty wooden house floats and turns, a metal car slides along the bottom, bricks lie in a heap near the hole.

## What went wrong on the way

- A wide hole made of separate jets passed half the water it should. Now a wide opening that reaches the ground is part of the height field, and the lintel only limits the depth under it.
- Houses with evenly spread mass all ended up on their roofs. Toy houses have a heavy base, and with one most of them stay upright.
- Jets shaded as plain clear water looked like crumpled cellophane. With fixed streaks of air it became corrugated plastic. It started to look like water when neighbouring drops sped up and slowed down together and the streaks moved with them.
- Shock fronts one cell wide looked like cracks. They are spread over a few cells before drawing.
- The first version showed a black picture on an iPhone. WebKit rejects depth-only pipelines inside render bundles, and one rejected call throws away the commands of the whole frame. Chrome accepts them. Shadows are now drawn straight into their pass.
- The same version took about 30 seconds to start there. WebKit builds pipelines one after another, and in our measurements every kind of texture a pipeline mentions (2d, 3d, cube, depth) added about 0.2 seconds on an M4 Pro, while plain arithmetic was almost free. Merging pipelines, naming only the textures each one needs and passing water data through buffers cut a cold start on the Mac from 15.4 to about 6 seconds.
