// Compares two scripts/bench.mjs JSON runs and exits nonzero on regressions.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REGRESSION_TOLERANCE = 1.05;

function readRun(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function metricNames(before, after) {
  return [...new Set([...Object.keys(before.results ?? {}), ...Object.keys(after.results ?? {})])];
}

function targetDefinitions(before, after) {
  return { ...before.config?.targets, ...after.config?.targets };
}

export function compareBenchmarkRuns(before, after) {
  const targets = targetDefinitions(before, after);
  const rows = [];
  const failures = [];

  for (const name of metricNames(before, after)) {
    const beforeMetric = before.results?.[name];
    const afterMetric = after.results?.[name];
    const target = targets[name];
    if (!beforeMetric || !afterMetric) {
      rows.push({
        name,
        beforeMs: null,
        afterMs: null,
        speedup: null,
        target: target?.minSpeedup ?? null,
        status: 'missing',
      });
      if (target) failures.push(`${name}: missing from one benchmark run`);
      continue;
    }

    const speedup = beforeMetric.medianMsPerOp / afterMetric.medianMsPerOp;
    const medianRegressed =
      afterMetric.medianMsPerOp > beforeMetric.medianMsPerOp * REGRESSION_TOLERANCE;
    const minRegressed = afterMetric.minMsPerOp > beforeMetric.minMsPerOp * REGRESSION_TOLERANCE;
    const regressed = medianRegressed && minRegressed;
    const missedTarget = target?.minSpeedup !== undefined && speedup < target.minSpeedup;
    const status = missedTarget ? 'target missed' : regressed ? 'regression' : 'pass';
    rows.push({
      name,
      beforeMs: beforeMetric.medianMsPerOp,
      afterMs: afterMetric.medianMsPerOp,
      speedup,
      target: target?.minSpeedup ?? null,
      status,
    });
    if (regressed) {
      failures.push(
        `${name}: median regression ${((afterMetric.medianMsPerOp / beforeMetric.medianMsPerOp - 1) * 100).toFixed(1)}% exceeds 5%`,
      );
    }
    if (missedTarget) {
      failures.push(
        `${name}: speedup ${speedup.toFixed(2)}x is below required ${target.minSpeedup.toFixed(2)}x`,
      );
    }
  }

  return { rows, failures, passed: failures.length === 0 };
}

function formatMs(value) {
  return value === null ? 'n/a' : value.toFixed(6);
}

function formatSpeedup(value) {
  return value === null ? 'n/a' : `${value.toFixed(2)}x`;
}

export function renderMarkdownReport(comparison) {
  const lines = [
    '| metric | before ms/op | after ms/op | speedup | target | result |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const row of comparison.rows) {
    lines.push(
      `| ${row.name} | ${formatMs(row.beforeMs)} | ${formatMs(row.afterMs)} | ${formatSpeedup(row.speedup)} | ${row.target === null ? 'none' : `${row.target.toFixed(2)}x`} | ${row.status} |`,
    );
  }
  if (comparison.failures.length > 0) {
    lines.push('', 'Failures:');
    for (const failure of comparison.failures) lines.push(`- ${failure}`);
  }
  return `${lines.join('\n')}\n`;
}

function runNegativeControl() {
  const before = {
    config: { targets: { targetMetric: { minSpeedup: 1.3 } } },
    results: {
      stableMetric: { medianMsPerOp: 1, minMsPerOp: 1 },
      regressionMetric: { medianMsPerOp: 1, minMsPerOp: 1 },
      targetMetric: { medianMsPerOp: 1, minMsPerOp: 1 },
    },
  };
  const after = {
    config: { targets: { targetMetric: { minSpeedup: 1.3 } } },
    results: {
      stableMetric: { medianMsPerOp: 1, minMsPerOp: 1 },
      regressionMetric: { medianMsPerOp: 1.06, minMsPerOp: 1.06 },
      targetMetric: { medianMsPerOp: 0.9, minMsPerOp: 0.9 },
    },
  };
  const comparison = compareBenchmarkRuns(before, after);
  const report = renderMarkdownReport(comparison);
  const detectsRegression = comparison.failures.some((failure) =>
    failure.includes('regressionMetric'),
  );
  const detectsTarget = comparison.failures.some((failure) => failure.includes('targetMetric'));
  if (comparison.passed || !detectsRegression || !detectsTarget || !report.includes('| metric |')) {
    console.error('bench-report negative control FAILED');
    process.exit(1);
  }
  console.log('bench-report negative control ok');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === '--self-test') {
    runNegativeControl();
  } else {
    if (args.length !== 2) {
      console.error('usage: node scripts/bench-report.mjs <before.json> <after.json>');
      process.exit(2);
    }
    const comparison = compareBenchmarkRuns(readRun(args[0]), readRun(args[1]));
    process.stdout.write(renderMarkdownReport(comparison));
    if (!comparison.passed) process.exit(1);
  }
}
