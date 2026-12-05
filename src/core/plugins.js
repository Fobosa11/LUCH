export function createPluginApi(host = {}) {
  const tools = new Map();
  const generators = new Map();
  const macros = new Map();
  return {
    registerTool(tool) {
      if (!tool?.id || typeof tool.run !== 'function') throw new Error('Plugin tool requires id and run');
      tools.set(tool.id, tool);
      return () => tools.delete(tool.id);
    },
    registerGenerator(id, generator) {
      if (!id || typeof generator !== 'function') throw new Error('Generator requires id and function');
      generators.set(id, generator);
      return () => generators.delete(id);
    },
    registerMacro(id, macro) {
      if (!id || typeof macro !== 'function') throw new Error('Macro requires id and function');
      macros.set(id, macro);
      return () => macros.delete(id);
    },
    list() {
      return { tools: [...tools.keys()], generators: [...generators.keys()], macros: [...macros.keys()] };
    },
    async runTool(id, context = {}) {
      const tool = tools.get(id);
      if (!tool) throw new Error(`Unknown plugin tool: ${id}`);
      return tool.run({ ...host, ...context });
    },
  };
}
