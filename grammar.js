/**
 * Tree-sitter grammar for the Blood language.
 *
 * Mirrors the compiler's canonical syntax (compiler/syntax/parse_token_kinds.blood
 * and compiler/syntax/parse_*.blood).
 *
 * One deliberate deviation: Blood treats a newline as a statement separator, so a
 * line-leading `-`, `[`, or `|` starts a new statement in the real parser. This
 * grammar keeps whitespace (including newlines) in `extras`, which avoids
 * complicating the lexer at the cost of occasionally merging a line-leading token
 * into the previous expression.
 *
 * Comments are `//` (line) and `///` (doc) to end of line; block comments do not exist.
 */

const PREC = {
  ASSIGN: 0,
  RANGE: 1,
  NULLISH: 2,
  OR: 3,
  AND: 4,
  IS: 5,
  EQUAL: 6,
  COMPARE: 7,
  BITOR: 8,
  XOR: 9,
  BITAND: 10,
  SHIFT: 11,
  PLUS: 12,
  TIMES: 13,
  UNARY: 14,
  CAST: 15,
  POSTFIX: 16,
};

// 12 WIRE_SCALARS (compiler/codec/codec_type_derive.blood) plus prelude `str`.
// TypeHead builtins (`simd`, `buf`) are matched in queries/highlights.scm.
const SCALARS = [
  'bool', 'str',
  'u8', 'u16', 'u32', 'u64',
  'i8', 'i16', 'i32', 'i64',
  'f16', 'f32', 'f64',
];

module.exports = grammar({
  name: 'blood',

  word: $ => $.identifier,

  extras: $ => [
    $.doc_comment,
    $.line_comment,
    /[\s\uFEFF\u2060\u200B]/,
  ],

  // Scanned in src/scanner.c. A string fragment is external so a `//` or `///`
  // comment — an extra, valid in every state — can never out-match it and
  // swallow a string's closing quote from inside it.
  externals: $ => [$.string_content],

  conflicts: $ => [
    [$.closure_type, $.tuple_type],
    [$.closure_type_parameter, $.tuple_type],
    [$.primary, $.construct_expr],
    [$.path],
    [$.type_parameter],
    [$.where_clause],
    [$.spread],
    [$.dollar_hole],
    [$.assignment_expr, $.assert_expr],
    [$.assignment_expr, $.fail_expr],
    [$.assignment_expr, $.return_expr],
    [$.assignment_expr, $.break_expr],
    [$.assignment_expr, $.try_result_expr],
    [$.assignment_expr, $.closure],
    [$._postfix, $.call_block_expr],
    [$._postfix, $.construct_expr],
    [$.type_path],
    [$.type_segment],
    // The `<` fork: after a postfix expression, `<` can start a binary
    // comparison or type arguments (generic call / applied member / construct
    // head). prec.dynamic(1) on the type-args rules breaks ties only when both
    // parses complete (e.g. `a<b>(c)` vs `(a<b)>(c)`).
    [$._expr, $.generic_call_expr, $.applied_member_expr, $.applied_head],
    // `[x for y in z]`: the element comma is optional, so `for` can continue
    // the list or start the comprehension clause.
    [$.list_expr, $.comprehension],
    [$.if_expr],
    [$.for_expr],
    [$.requires_clause, $.assignment_expr],
    [$.ensures_clause, $.assignment_expr],
    [$.match_arm],
    [$.return_expr],
    [$.break_expr],
    [$.continue_expr],
    [$.visibility, $._ident],
    [$.scope_expr, $._ident],
    [$.fork_expr, $._ident],
    [$.all_expr, $._ident],
    [$.race_expr, $._ident],
    [$.with_timeout_expr, $._ident],
    // Additional contextual words allowed in `_ident` (compiler/syntax/parse_words.blood).
    [$.view_type, $._ident],
    [$.view_type, $._binder, $._ident],
    [$.dyn_type, $._ident],
    [$._binder, $._ident],
    [$.defer_statement, $._ident],
    [$.assert_expr, $._ident],
    [$.fail_expr, $._ident],
    [$.provide_expr, $._ident],
    [$.try_expr, $.try_result_expr, $._ident],
    [$.try_result_expr, $._ident],
    [$._expr, $.try_expr],
    [$.path_segment, $.block_params],
  ],

  rules: {
    // =====================================================================
    // Source and items
    // =====================================================================

    source_file: $ => seq(
      optional($.shebang),
      repeat($._item),
    ),

    shebang: _ => token(/#![^\n]*/),

    _item: $ => choice(
      $.namespace_item,
      $.fn_item,
      $.struct_item,
      $.enum_item,
      $.const_item,
      $.type_item,
      $.test_item,
      $.service_item,
      $.layer_item,
      $.bundle_item,
      $.trait_item,
      $.impl_item,
    ),

    visibility: _ => choice('pub', 'priv'),

    namespace_item: $ => seq('namespace', $._bare_path, optional(';')),

    fn_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      'fn',
      field('name', $._bare_path),
      optional($.type_parameters),
      field('parameters', $.parameters),
      optional(seq('->', field('return', $._type))),
      repeat($._clause),
      optional(choice(
        field('body', $.block),
        seq('=', field('body', choice($._expr, $.attribute)), optional(';')),
        ';',
      )),
    ),

    _clause: $ => choice(
      $.needs_clause,
      $.fails_clause,
      $.where_clause,
      $.requires_clause,
      $.ensures_clause,
      $.from_clause,
    ),

    // `from s`, `from a, b`, `from {}` or `from { a, b }` after a return type.
    from_clause: $ => seq(
      'from',
      choice(
        $.brace_list,
        seq($._name, repeat(seq(',', $._name))),
      ),
    ),

    needs_clause: $ => seq('needs', $.brace_list),
    fails_clause: $ => choice(seq('fails', $.brace_list), seq('fails', $.path)),
    where_clause: $ => seq('where', repeat1(seq($.type_parameter, optional(',')))),
    requires_clause: $ => seq('requires', $._expr),
    ensures_clause: $ => seq('ensures', $._expr),

    brace_list: $ => seq('{', repeat(seq($._bare_path, optional(','))), '}'),

    parameters: $ => seq('(', repeat(seq($.parameter, optional(','))), ')'),

    parameter: $ => seq(
      // `...` marks a C-variadic boundary in an extern service op.
      optional('...'),
      repeat($.attribute),
      optional($._binder),
      field('name', $._name),
      ':',
      field('type', $._type),
    ),

    struct_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      optional('linear'),
      'struct',
      field('name', $._bare_path),
      optional($.type_parameters),
      '{',
      repeat(seq($.field, optional(','))),
      '}',
    ),

    field: $ => seq(
      repeat($.attribute),
      optional($.visibility),
      field('name', $._name),
      ':',
      field('type', $._type),
      optional(seq('=', field('default', $._expr))),
    ),

    enum_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      optional('linear'),
      'enum',
      field('name', $._bare_path),
      optional($.type_parameters),
      '{',
      repeat(seq($.variant, optional(','))),
      '}',
    ),

    variant: $ => seq(
      repeat($.attribute),
      optional($.visibility),
      field('name', $._name),
      optional(choice(
        seq('{', repeat(seq($.field, optional(','))), '}'),
        seq('(', repeat1(seq($._type, optional(','))), ')'),
      )),
    ),

    const_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      'const',
      field('name', $._bare_path),
      ':',
      field('type', $._type),
      '=',
      field('value', choice($._expr, $.attribute)),
      optional(';'),
    ),

    type_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      'type',
      field('name', $._bare_path),
      optional($.type_parameters),
      '=',
      field('value', $._type),
      optional(seq('where', $._expr)),
      optional(';'),
    ),

    test_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      'test',
      field('name', $.string),
      optional($.parameters),
      field('body', $.block),
    ),

    service_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      optional('shareable'),
      optional('extern'),
      'service',
      field('name', $._bare_path),
      optional($.type_parameters),
      optional(seq('default', field('default', $.type_path))),
      '{',
      repeat($._member),
      '}',
    ),

    bundle_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      'bundle',
      field('name', $._bare_path),
      '=',
      field('items', $.brace_list),
      optional(';'),
    ),

    layer_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      'layer',
      field('name', $._bare_path),
      choice(
        seq(
          optional($.parameters),
          ':',
          field('service', $.type_path),
          repeat(seq(',', field('service', $.type_path))),
          optional($.needs_clause),
          optional($.fails_clause),
          '{',
          repeat(choice($._member, seq('..', optional(',')))),
          '}',
        ),
        seq('=', field('bundle', $.brace_list), optional(';')),
      ),
    ),

    trait_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      'trait',
      field('name', $._bare_path),
      optional($.type_parameters),
      '{',
      repeat(choice($.fn_item, $.const_item)),
      '}',
    ),

    impl_item: $ => seq(
      repeat(choice($.attribute, $.pin)),
      optional($.visibility),
      'impl',
      optional($.type_parameters),
      field('trait', $.type_path),
      'for',
      field('type', $._type),
      choice(
        seq('{', repeat(choice($.fn_item, $.const_item)), '}'),
        ';',
      ),
    ),

    _member: $ => choice($.fn_item, $.const_item, $.let_member),

    let_member: $ => seq(
      'let',
      field('name', $._name),
      optional(seq(':', field('type', $._type))),
      '=',
      field('value', $._expr),
      optional(';'),
    ),

    type_parameters: $ => seq(
      '<',
      repeat(seq($.type_parameter, optional(','))),
      '>',
    ),

    type_parameter: $ => seq(
      field('name', $._name),
      optional(seq(':', repeat1(seq(optional('?'), $._type, optional('+'))))),
    ),

    // =====================================================================
    // Types
    // =====================================================================

    _type: $ => choice(
      $.type_path,
      $.scalar_type,
      $.self_type,
      $.view_type,
      $.dyn_type,
      $.closure_type,
      $.pipe_closure_type,
      $.fn_type,
      $.tuple_type,
      $.slice_type,
      $.array_type,
      $.dollar_hole,
    ),

    scalar_type: _ => choice(...SCALARS),

    self_type: _ => 'Self',

    view_type: $ => prec.right(seq('view', $._type)),

    dyn_type: $ => seq('dyn', $.type_path),

    closure_type: $ => prec.right(seq(
      '(',
      repeat(seq($.closure_type_parameter, optional(','))),
      ')',
      choice('->', '=>'),
      field('return', $._type),
      optional($.fails_clause),
    )),

    pipe_closure_type: $ => prec.right(seq(
      choice(
        seq('|', repeat(seq($.closure_type_parameter, optional(','))), '|'),
        '||',
      ),
      '->',
      field('return', $._type),
      optional($.fails_clause),
    )),

    closure_type_parameter: $ => seq(
      optional($._binder),
      optional(seq(field('name', $._name), ':')),
      field('type', $._type),
    ),

    fn_type: $ => prec.right(seq(
      'fn',
      '(',
      repeat(seq($._type, optional(','))),
      ')',
      optional(seq('->', field('return', $._type))),
    )),

    tuple_type: $ => seq(
      '(',
      repeat(seq($._type, optional(','))),
      ')',
    ),

    slice_type: $ => seq('[', $._type, ']'),

    array_type: $ => seq('[', $._type, ';', $._expr, ']'),

    // =====================================================================
    // Expressions
    // =====================================================================

    _expr: $ => choice(
      $.assignment_expr,
      $.binary_expr,
      $.unary_expr,
      $.cast_expr,
      $.catch_expr,
      $._postfix,
      $.call_block_expr,
      $.if_expr,
      $.match_expr,
      $.loop_expr,
      $.while_expr,
      $.for_expr,
      $.try_expr,
      $.try_result_expr,
      $.provide_expr,
      $.quote_expr,
      $.assert_expr,
      $.fail_expr,
      $.return_expr,
      $.break_expr,
      $.continue_expr,
      $.closure,
      $.construct_expr,
      $.block,
    ),

    assignment_expr: $ => prec.right(PREC.ASSIGN, seq(
      field('left', $._expr),
      choice('=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='),
      field('right', $._expr),
    )),

    binary_expr: $ => {
      const table = [
        ['..=', PREC.RANGE],
        ['..', PREC.RANGE],
        ['??', PREC.NULLISH],
        ['||', PREC.OR],
        ['&&', PREC.AND],
        ['is', PREC.IS],
        ['==', PREC.EQUAL],
        ['!=', PREC.EQUAL],
        ['<', PREC.COMPARE],
        ['<=', PREC.COMPARE],
        ['>', PREC.COMPARE],
        ['>=', PREC.COMPARE],
        ['|', PREC.BITOR],
        ['^', PREC.XOR],
        ['&', PREC.BITAND],
        ['<<', PREC.SHIFT],
        ['>>', PREC.SHIFT],
        ['+', PREC.PLUS],
        ['-', PREC.PLUS],
        ['*', PREC.TIMES],
        ['/', PREC.TIMES],
        ['%', PREC.TIMES],
      ];
      return choice(
        ...table.map(([operator, precedence]) =>
          prec.left(precedence, seq(field('left', $._expr), operator, field('right', $._expr)))
        ),
      );
    },

    unary_expr: $ => prec(PREC.UNARY, seq(choice('!', '-', '~', 'move'), $._expr)),

    cast_expr: $ => prec.left(PREC.CAST, seq($._expr, 'as', $._type)),

    catch_expr: $ => prec.left(PREC.POSTFIX, seq(
      field('value', $._postfix),
      'catch',
      '{',
      repeat(seq($.catch_arm, optional(','))),
      '}',
    )),

    _postfix: $ => choice(
      $.primary,
      $.scope_expr,
      $.fork_expr,
      $.all_expr,
      $.race_expr,
      $.with_timeout_expr,
      $.call_expr,
      $.generic_call_expr,
      $.applied_member_expr,
      $.member_expr,
      $.index_expr,
      $.question_expr,
    ),

    call_expr: $ => prec.left(PREC.POSTFIX, seq(
      field('function', $._postfix),
      '(',
      repeat(seq($.argument, optional(','))),
      ')',
    )),

    generic_call_expr: $ => prec.dynamic(1, seq(
      field('function', $._postfix),
      $.type_arguments,
      '(',
      repeat(seq($.argument, optional(','))),
      ')',
    )),

    applied_member_expr: $ => prec.dynamic(1, seq(
      field('object', $._postfix),
      $.type_arguments,
      '.',
      field('property', $._member_name),
    )),

    call_block_expr: $ => seq(
      field('function', choice($.call_expr, $.generic_call_expr)),
      field('body', $.block),
    ),

    argument: $ => choice(
      $.spread,
      seq(
        optional($._binder),
        optional(seq(field('label', $._name), ':')),
        field('value', $._expr),
      ),
    ),

    _member_name: $ => choice($._name, $.tuple_index, alias($.scalar_type, $.identifier)),

    tuple_index: _ => token(/[0-9]+/),

    member_expr: $ => prec.left(PREC.POSTFIX, seq(
      field('object', $._postfix),
      '.',
      field('property', choice($._member_name, $.dollar_hole)),
    )),

    index_expr: $ => prec.left(PREC.POSTFIX, seq(
      field('object', $._postfix),
      '[',
      field('index', choice(
        $.spread,
        seq($._expr, '..'),
        $._expr,
      )),
      ']',
    )),

    question_expr: $ => prec.left(PREC.POSTFIX, seq($._postfix, '?')),

    primary: $ => choice(
      $.path,
      $.implicit_variant,
      $.self,
      $.self_type,
      $._literal,
      $.dollar_hole,
    ),

    path: $ => seq($.path_segment, repeat(seq('.', $.path_segment))),

    path_segment: $ => field('name', choice($._name, alias($.scalar_type, $.identifier))),

    type_path: $ => seq($.type_segment, repeat(seq('.', $.type_segment))),

    type_segment: $ => seq($._name, optional($.type_arguments)),

    _bare_path: $ => seq($._name, repeat(seq('.', $._name))),

    type_arguments: $ => seq(
      '<',
      repeat(seq(choice($._type, $.number), optional(','))),
      // Dedicated closer token so nested `Vec<Vec<u64>>` lexes as two `>`s.
      alias(token(prec(1, '>')), '>'),
    ),

    implicit_variant: $ => seq('.', $._member_name),

    _literal: $ => choice(
      $.number,
      $.string,
      $.block_string,
      $.bytes_string,
      $.c_string,
      $.char,
      $.boolean,
      $.unit,
      $.list_expr,
      $.repeat_expr,
      $.tuple_expr,
    ),

    unit: $ => seq('(', ')'),

    tuple_expr: $ => seq('(', repeat1(seq($._expr, optional(','))), ')'),

    list_expr: $ => seq(
      '[',
      choice(
        $.comprehension,
        $.map_literal,
        repeat(seq(choice($.spread, $._expr), optional(','))),
      ),
      ']',
    ),

    map_literal: $ => seq(
      $.map_entry,
      repeat(seq(',', $.map_entry)),
      optional(','),
    ),

    map_entry: $ => seq(
      field('key', $._expr),
      ':',
      field('value', $._expr),
    ),

    comprehension: $ => prec.dynamic(1, seq(
      optional(seq(field('key', $._expr), ':')),
      field('item', $._expr),
      'for',
      field('pattern', $._expr),
      optional(seq(':', field('type', $._type))),
      'in',
      optional(choice('mut', 'move')),
      field('source', $._expr),
      optional(seq(choice('..', '..='), field('end', $._expr))),
      optional(seq('if', field('filter', $._expr))),
    )),

    repeat_expr: $ => seq('[', $._expr, ';', field('count', $._expr), ']'),

    spread: $ => seq('..', optional($._expr)),

    applied_head: $ => prec.dynamic(1, seq($._postfix, $.type_arguments)),

    construct_expr: $ => seq(
      choice(
        $.path,
        $.self_type,
        $.implicit_variant,
        $.applied_member_expr,
        $.applied_head,
        $.dollar_hole,
      ),
      '{',
      repeat(seq($.field_initializer, optional(','))),
      '}',
    ),

    field_initializer: $ => choice(
      seq(field('name', $._name), ':', field('value', $._expr)),
      field('name', $._name),
      $.spread,
    ),

    block: $ => seq(
      '{',
      optional(seq($.block_params, '=>')),
      repeat($.statement),
      '}',
    ),

    block_params: $ => repeat1(seq(
      optional($._binder),
      field('name', $._name),
      optional(seq(':', field('type', $._type))),
      optional(','),
    )),

    statement: $ => choice(
      $.let_statement,
      $.defer_statement,
      seq($.spread, optional(';')),
      seq($._expr, optional(';')),
    ),

    // Canonical `let`: a binding is mutable until borrowed.
    let_statement: $ => seq(
      'let',
      field('pattern', $._expr),
      optional(seq(':', field('type', $._type))),
      '=',
      field('value', $._expr),
      optional(seq('else', field('otherwise', $.block))),
      optional(';'),
    ),

    defer_statement: $ => seq(choice('defer', 'errdefer'), $._expr, optional(';')),

    if_expr: $ => seq(
      'if',
      field('condition', $._expr),
      field('then', $.block),
      optional(seq('else', choice($.if_expr, field('else', $.block)))),
    ),

    match_expr: $ => seq(
      'match',
      field('value', $._expr),
      '{',
      repeat(seq($.match_arm, optional(','))),
      '}',
    ),

    match_arm: $ => choice(
      seq(
        field('pattern', choice($._expr, $.spread)),
        optional(seq('if', field('guard', $._expr))),
        '=>',
        field('value', $._expr),
      ),
      $.spread,
    ),

    loop_expr: $ => seq(
      'loop',
      optional(seq('(', repeat(seq($.loop_state, optional(','))), ')')),
      field('body', $.block),
    ),

    loop_state: $ => seq(
      field('name', $._name),
      optional(seq(':', field('type', $._type))),
      '=',
      field('value', $._expr),
    ),

    while_expr: $ => seq(
      'while',
      field('condition', $._expr),
      field('body', $.block),
    ),

    for_expr: $ => seq(
      'for',
      field('pattern', $._expr),
      optional(seq(':', field('type', $._type))),
      'in',
      optional(choice('mut', 'move')),
      field('iterable', $._expr),
      field('body', $.block),
      optional(seq('else', field('else', $.block))),
    ),

    try_expr: $ => seq(
      'try',
      field('body', $.block),
      'catch',
      '{',
      repeat(seq($.catch_arm, optional(','))),
      '}',
    ),

    try_result_expr: $ => seq('try', field('operand', $._expr)),

    catch_arm: $ => seq(
      field('pattern', $._expr),
      optional(seq('if', field('guard', $._expr))),
      '=>',
      choice(field('value', $._expr), '?'),
    ),

    provide_expr: $ => seq(
      'provide',
      '{',
      repeat(seq(optional(choice('mut', 'move')), $._expr, optional(','))),
      '}',
      field('body', $.block),
    ),

    // Contextual concurrency expression heads (compiler/syntax/parse_expr.blood).
    // `scope`, `fork`, `all`, `race`, `race_ok`, and `with_timeout` remain valid identifiers elsewhere via `_ident`.
    scope_expr: $ => prec.dynamic(1, seq(
      'scope',
      optional(seq(
        '(',
        field('option', $.identifier),
        '=',
        field('max_concurrency', $.number),
        ')',
      )),
      field('body', $.block),
    )),

    fork_expr: $ => prec.dynamic(1, seq(
      'fork',
      field('body', $.block),
    )),

    all_expr: $ => prec.dynamic(1, seq(
      'all',
      '{',
      repeat(seq(field('arm', $._expr), optional(','))),
      '}',
    )),

    race_expr: $ => prec.dynamic(1, seq(
      choice('race', 'race_ok'),
      '{',
      repeat(seq(field('arm', $._expr), optional(','))),
      '}',
    )),

    with_timeout_expr: $ => prec.dynamic(1, seq(
      'with_timeout',
      '(',
      field('duration', $._expr),
      ')',
      field('body', $.block),
    )),

    // `quote` is a keyword only when `{` follows it; otherwise a plain identifier.
    quote_expr: $ => seq(
      $.quote_open,
      optional(seq($.block_params, '=>')),
      repeat($.statement),
      '}',
    ),

    quote_open: _ => token(seq('quote', /[ \t]*/, '{')),

    dollar_hole: $ => choice(
      seq('$', field('name', $._ident), optional(seq(':', field('type', $._type)))),
      seq('$', '(', $._expr, ')'),
    ),

    assert_expr: $ => prec.dynamic(1, seq('assert', $._expr)),
    fail_expr: $ => prec.dynamic(1, seq('fail', $._expr)),

    return_expr: $ => seq('return', optional($._expr)),
    break_expr: $ => seq('break', optional($._expr)),
    continue_expr: $ => seq(
      'continue',
      optional(seq('(', repeat(seq($.argument, optional(','))), ')')),
    ),

    closure: $ => seq(
      '|',
      optional(repeat(seq($.closure_parameter, optional(',')))),
      '|',
      optional(seq('->', field('return', $._type))),
      field('body', $._expr),
    ),

    closure_parameter: $ => seq(
      optional($._binder),
      field('name', $._name),
      optional(seq(':', field('type', $._type))),
    ),

    _binder: $ => choice('mut', 'move', 'view'),

    self: _ => 'self',

    // =====================================================================
    // Attributes
    // =====================================================================

    attribute: $ => seq(
      '@',
      $._bare_path,
      optional(seq('(', repeat(seq($.attribute_argument, optional(','))), ')')),
    ),

    attribute_argument: $ => choice(
      seq(field('key', $._name), ':', field('value', $._expr)),
      $._expr,
    ),

    pin: _ => token(seq('@#', /[0-9a-fA-F]+/)),

    // =====================================================================
    // Lexical
    // =====================================================================

    // Contextual words accepted as plain identifiers (compiler/syntax/parse_words.blood).
    _ident: $ => choice(
      $.identifier,
      alias(choice(
        'pub', 'default', 'bundle', 'shareable',
        'extern', 'service', 'layer', 'trait', 'impl', 'type', 'linear',
        'is', 'as', 'in', 'where', 'from', 'needs', 'fails', 'catch',
        'defer', 'errdefer', 'view', 'dyn',
        'assert', 'fail', 'try', 'provide',
        'scope', 'fork', 'all', 'race', 'race_ok', 'with_timeout',
      ), $.identifier),
    ),

    _name: $ => choice($._ident, $.raw_identifier),

    identifier: _ => /[A-Za-z_][A-Za-z0-9_]*/,

    raw_identifier: _ => /r#[A-Za-z_][A-Za-z0-9_]*/,

    doc_comment: _ => token(prec(1, /\/\/\/[^\n]*/)),

    line_comment: _ => token(/\/\/[^\n]*/),

    boolean: _ => choice('true', 'false'),

    number: _ => token(choice(
      /0[xX][0-9a-fA-F]([0-9a-fA-F_]*[0-9a-fA-F])?(u8|u16|u32|u64|i8|i16|i32|i64)?/,
      /0[oO][0-7]([0-7_]*[0-7])?(u8|u16|u32|u64|i8|i16|i32|i64)?/,
      /0[bB][01]([01_]*[01])?(u8|u16|u32|u64|i8|i16|i32|i64)?/,
      /[0-9]([0-9_]*[0-9])?\.[0-9]([0-9_]*[0-9])?([eE][-+]?[0-9]([0-9_]*[0-9])?)?_?(f32|f64)?/,
      /[0-9]([0-9_]*[0-9])?[eE][-+]?[0-9]([0-9_]*[0-9])?_?(f32|f64)?/,
      /[0-9]([0-9_]*[0-9])?(_?(f32|f64)|u8|u16|u32|u64|i8|i16|i32|i64)?/,
    )),

    string: $ => seq(
      '"',
      repeat(choice(
        $.interpolation_name,
        $.interpolation_expression,
        $.escape_sequence,
        $.string_dollar,
        $.string_dollar_raw,
        $.string_content,
      )),
      '"',
    ),

    // `$$` is a literal dollar; a `$` starting nothing else is raw text.
    string_dollar: _ => token('$$'),

    string_dollar_raw: _ => token(prec(-1, /\$/)),

    interpolation_name: _ => token(seq('$', /[A-Za-z_][A-Za-z0-9_]*/)),

    interpolation_expression: $ => seq(token(/\$\{/), $._expr, '}'),

    escape_sequence: _ => token(/\\([^xu\n]|x[0-9a-fA-F]{2}|u\{\+?[0-9a-fA-F]+\})/),

    block_string: _ => token(/"""([^"]|"[^"]|""[^"])*"""/),

    bytes_string: _ => token(/b"([^"\\\n]|\\[^\n])*"/),

    c_string: _ => token(/c"([^"\\\n]|\\[^\n])*"/),

    char: _ => token(/'([^'\\\n]|\\[^\n])+'/),
  },
});
