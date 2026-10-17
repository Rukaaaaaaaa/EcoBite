import { runBagAvailableSimulation } from './simulate.js';

/**
 * Prints the synthetic simulation report as JSON. No database, network or
 * clock: see ../README.md ("Simulation") for the command.
 */
process.stdout.write(`${JSON.stringify(runBagAvailableSimulation(), null, 2)}\n`);
