// Use for the three saved tools/call examples in the guide.
pm.test("MCP tool call returned a result", () => {
  pm.expect(pm.request.method).to.equal("tools/call");
  pm.expect(pm.response.error).to.be.undefined;
  pm.expect(pm.response.result).to.exist;
});

pm.test("The tool returned the expected business result", () => {
  const { name, arguments: args } = pm.request.params;
  const result = pm.response.result;
  if (name === "get_build" && args.buildId === "build-missing") {
    pm.expect(result.isError).to.equal(true);
    pm.expect(result.content[0].text).to.include("Build not found");
    return;
  }
  pm.expect(result.isError).not.to.equal(true);
  if (name === "get_build") {
    pm.expect(result.structuredContent).to.include({
      buildId: "build-001", project: "demo", outcome: "success"
    });
  } else {
    pm.expect(name).to.equal("validate_pipeline");
    pm.expect(result.structuredContent).to.include({
      valid: false, reason: "TEST_REQUIRED_BEFORE_DEPLOY"
    });
  }
});
