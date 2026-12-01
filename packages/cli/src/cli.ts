export interface CliIo {
  stdout: { write(chunk: string): unknown };
  stderr: { write(chunk: string): unknown };
  cwd: string;
}

/**
 * CLI entry used by the `strictkit` bin and by tests.
 * Stub: returns 99 so the test-first commit fails for a wrong exit code
 * (not a missing module). Implementation lands in the following commit.
 */
export async function runCli(
  _args: string[] = [],
  _io: Partial<CliIo> = {},
): Promise<number> {
  return 99;
}
