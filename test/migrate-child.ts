// A server of this version on the data directory `argv[2]` with the plugins `argv[3]`, in a process of its own that its
// test kills (`migration.test.ts`): it tells its parent once it started, and runs until it dies.

import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";

await testServer({ plugins: [process.argv[3]!, TEST_MODEL_PROVIDER], dataDir: process.argv[2]! }, context);
process.send?.("started");
