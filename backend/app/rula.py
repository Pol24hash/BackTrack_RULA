"""RULA scoring, transcribed from the Ergonomics Plus worksheet."""

def _rows(s):
    return [[int(c) for c in row] for row in s.split()]

# rows: (upper arm, lower arm); cols: (wrist, twist)
TABLE_A = _rows("""12222333 22223333 23333344 23333444 33333444 34444455
33444455 34444455 44444555 44444555 44444555 44455566
55555667 56666777 66677778 77777889 88888999 99999999""")
# rows: neck; cols: (trunk, legs)
TABLE_B = _rows("""132334556677 232345556777 333445566777
555667777788 777778888888 888888899999""")
# rows: wrist/arm score; cols: neck/trunk/leg score
TABLE_C = _rows("""1233455 2234455 3334456 3334566 4445677 4456677 5566777 5567777""")

def clamp(v, lo, hi):
    return max(lo, min(hi, v))

def upper_arm(deg):
    return 1 if deg <= 20 else 2 if deg <= 45 else 3 if deg <= 90 else 4

def lower_arm(deg):
    return 1 if 60 <= deg <= 100 else 2

def wrist(deg, tol):
    return 1 if deg <= tol else 2 if deg <= 15 else 3

def neck(deg):
    return 1 if deg <= 10 else 2 if deg <= 20 else 3

def trunk(deg, tol):
    return 1 if deg <= tol else 2 if deg <= 20 else 3 if deg <= 60 else 4

def table_a(ua, la, wr, tw):
    row = (clamp(ua, 1, 6) - 1) * 3 + clamp(la, 1, 3) - 1
    return TABLE_A[row][(clamp(wr, 1, 4) - 1) * 2 + clamp(tw, 1, 2) - 1]

def table_b(nk, tr, legs):
    return TABLE_B[clamp(nk, 1, 6) - 1][(clamp(tr, 1, 6) - 1) * 2 + clamp(legs, 1, 2) - 1]

def table_c(a, b):
    return TABLE_C[clamp(a, 1, 8) - 1][clamp(b, 1, 7) - 1]

def action(score):
    if score <= 2: return "Acceptable posture"
    if score <= 4: return "Investigate; change may be needed"
    if score <= 6: return "Investigate; change soon"
    return "Investigate and implement change"