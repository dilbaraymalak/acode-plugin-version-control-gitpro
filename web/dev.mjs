import { createServer, prepare } from "./server.mjs";
import { buildAll } from "./build.mjs";

await prepare();

const app = createServer();

let reloadTimer;
await buildAll({
  watch: true,
  onRebuild: (result) => {
    if (result.errors.length > 0) {
      console.error(`Build failed with ${result.errors.length} error(s)`);
      return;
    }
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => app.broadcastReload(), 200);
  },
});

await app.listen();
console.log(`GitPro browser demo: http://localhost:${process.env.PORT || 3000}`);
