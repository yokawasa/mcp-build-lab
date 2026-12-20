pm.test("Connected to MCP Build Lab", () => {
  pm.expect(pm.response.server.name).to.equal("mcp-build-lab");
  pm.expect(pm.response.protocolVersion).to.equal("2026-07-28");
  pm.expect(pm.response.failures).to.be.empty;
});

pm.test("Expected tools and input contracts are available", () => {
  const expected = { get_build: "buildId", validate_pipeline: "stages", run_build: "project" };
  for (const [name, required] of Object.entries(expected)) {
    const tool = pm.response.tools.find(t => t.name === name);
    pm.expect(tool, name).to.exist;
    pm.expect(tool.inputSchema.required).to.include(required);
  }
});
