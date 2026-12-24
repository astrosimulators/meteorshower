/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.


/*
 * Function: u8_char_len
 * Return the size of a given utf-8 character.
 */
int u8_char_len(const char *c);

/*
 * Function: u8_upper
 * Make an utf-8 string uppercase.
 *
 * Parameters:
 *   dst    - destination buffer.
 *   str    - source string.
 *   size   - size of the destination buffer.  We always NULL terminate the
 *            string.
 */
void u8_upper(char *dst, const char *str, int size);

/*
 * Function: u8_char_len
 * Return the number of characters in a utf-8 string.
 */
int u8_len(const char *str);

/*
 * Function: u8_split_line
 * Split a single utf-8 string into several lines.
 *
 * Return the (visual) length of the longest line.
 *
 * Parameters:
 *   dst        - destination buffer, can be equal to src for in-place work
 *   len        - size of the destination buffer
 *   src        - source string
 *   min_chars  - minimum number of charaters of a line
 */
int u8_split_line(char *dst, int len, const char *src, int min_chars);
