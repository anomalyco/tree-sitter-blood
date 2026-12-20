#include "tree_sitter/parser.h"

#include <stdbool.h>
#include <stdint.h>

/// One external token: the plain fragment of a "…" string. It stops at the
/// closing quote, at an escape, at a `$` hole, and at a line break, matching
/// the compiler's string scanner (parse_string_scan.blood). It is external
/// so a `//` or `///` comment — an extra, valid in every state — can never
/// out-match it and swallow the string's closing quote from inside.

enum TokenType { STRING_CONTENT };

void *tree_sitter_blood_external_scanner_create(void) { return NULL; }

void tree_sitter_blood_external_scanner_destroy(void *payload) {
  (void)payload;
}

unsigned tree_sitter_blood_external_scanner_serialize(void *payload,
                                                      char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}

void tree_sitter_blood_external_scanner_deserialize(void *payload,
                                                    const char *buffer,
                                                    unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

static bool stop(int32_t c) {
  return c == '"' || c == '\\' || c == '$' || c == '\n' || c == '\r';
}

bool tree_sitter_blood_external_scanner_scan(void *payload, TSLexer *lexer,
                                             const bool *valid_symbols) {
  (void)payload;
  if (!valid_symbols[STRING_CONTENT]) return false;
  if (lexer->eof(lexer)) return false;
  if (stop(lexer->lookahead)) return false;

  lexer->advance(lexer, false);
  while (!lexer->eof(lexer) && !stop(lexer->lookahead)) {
    lexer->advance(lexer, false);
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = STRING_CONTENT;
  return true;
}
