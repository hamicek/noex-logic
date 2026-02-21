import type { ExpressionEvaluator } from '../evaluator.js';

import { $add, $subtract, $multiply, $divide, $mod, $abs, $round, $floor, $ceil } from './arithmetic.js';
import { $eq, $neq, $gt, $gte, $lt, $lte, $between, $in } from './comparison.js';
import { $and, $or, $not, $cond } from './logical.js';
import { $concat, $upper, $lower, $length, $trim, $substring } from './string.js';
import { $now, $year, $month, $day, $daysBetween, $dateAdd } from './date.js';
import { $sum, $avg, $min, $max, $count } from './aggregate.js';

/** Register all built-in operators on the given evaluator. */
export function registerBuiltinOperators(evaluator: ExpressionEvaluator): void {
  // Arithmetic
  evaluator.registerOperator('$add', $add);
  evaluator.registerOperator('$subtract', $subtract);
  evaluator.registerOperator('$multiply', $multiply);
  evaluator.registerOperator('$divide', $divide);
  evaluator.registerOperator('$mod', $mod);
  evaluator.registerOperator('$abs', $abs);
  evaluator.registerOperator('$round', $round);
  evaluator.registerOperator('$floor', $floor);
  evaluator.registerOperator('$ceil', $ceil);

  // Comparison
  evaluator.registerOperator('$eq', $eq);
  evaluator.registerOperator('$neq', $neq);
  evaluator.registerOperator('$gt', $gt);
  evaluator.registerOperator('$gte', $gte);
  evaluator.registerOperator('$lt', $lt);
  evaluator.registerOperator('$lte', $lte);
  evaluator.registerOperator('$between', $between);
  evaluator.registerOperator('$in', $in);

  // Logical
  evaluator.registerOperator('$and', $and);
  evaluator.registerOperator('$or', $or);
  evaluator.registerOperator('$not', $not);
  evaluator.registerOperator('$cond', $cond);

  // String
  evaluator.registerOperator('$concat', $concat);
  evaluator.registerOperator('$upper', $upper);
  evaluator.registerOperator('$lower', $lower);
  evaluator.registerOperator('$length', $length);
  evaluator.registerOperator('$trim', $trim);
  evaluator.registerOperator('$substring', $substring);

  // Date
  evaluator.registerOperator('$now', $now);
  evaluator.registerOperator('$year', $year);
  evaluator.registerOperator('$month', $month);
  evaluator.registerOperator('$day', $day);
  evaluator.registerOperator('$daysBetween', $daysBetween);
  evaluator.registerOperator('$dateAdd', $dateAdd);

  // Aggregate
  evaluator.registerOperator('$sum', $sum);
  evaluator.registerOperator('$avg', $avg);
  evaluator.registerOperator('$min', $min);
  evaluator.registerOperator('$max', $max);
  evaluator.registerOperator('$count', $count);
}
