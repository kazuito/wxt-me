import { appendFileSync } from "node:fs";

const record = (event) => appendFileSync(process.env.WXTME_E2E_WEB_EXT_LOG, `${event}\n`);

record("imported");

export default {
  cmd: {
    async run() {
      record("run");
      return { exit: async () => {} };
    },
  },
};
