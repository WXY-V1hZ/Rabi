import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "open") return nextResolve(specifier, context);
    return { shortCircuit: true, url: "data:text/javascript,export default async () => {}" };
  },
});
