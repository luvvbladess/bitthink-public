"""Bounded, double precision triangle surface tests for named static GLB instances."""
import numpy as np


def dot(a, b):
    return np.einsum('...i,...i->...', a, b)


def divide(a, b):
    return np.divide(a, b, out=np.zeros_like(a), where=b != 0)


def edge_face(a, b):
    # All directed edges of A against the plane and interior of B.
    p = a
    q = np.roll(a, -1, axis=1)
    origin = b[:, :1]
    normal = np.cross(b[:, 1:2] - origin, b[:, 2:3] - origin)
    n2 = dot(normal, normal)
    d, e = dot(p - origin, normal), dot(q - origin, normal)
    t = divide(d, d-e)
    hit = p + (q-p) * t[..., None]
    inside = np.ones_like(d, dtype=bool)
    crossing = (d != e) & (t >= 0) & (t <= 1)
    for i in range(3):
        start = b[:, i:i+1]
        inward = np.cross(normal, b[:, [(i+1)%3]] - start)
        inside &= dot(p-start, inward) >= 0
        crossing &= dot(hit-start, inward) >= 0
    return np.min(np.where(n2 > 0, np.where(crossing, 0.,
                  np.where(inside, divide(d*d, n2), np.inf)), np.inf))


def distance_squared(a, b):
    """Minimum across paired triangles, including coplanar and piercing cases."""
    best = min(edge_face(a,b), edge_face(b,a))
    if best == 0:
        return 0.
    # For disjoint edges the closest pair contains an endpoint or is interior to both.
    u = np.roll(a, -1, axis=1) - a
    uu = dot(u, u)
    for i in range(3):
        start = b[:, i:i+1]
        v = b[:, [(i+1)%3]] - start
        r = a - start
        vv = dot(v, v)
        for delta, direction, length2 in ((r,v,vv), (-r,u,uu)):
            f = divide(dot(delta, direction), length2).clip(0,1)
            diff = delta - f[...,None]*direction
            best = min(best, dot(diff,diff).min())
        cross = np.cross(u,v)
        denom = dot(cross,cross)
        s = divide(dot(np.cross(v,r),cross), denom)
        t = divide(dot(np.cross(u,r),cross), denom)
        interior = (denom > 0) & (s >= 0) & (s <= 1) & (t >= 0) & (t <= 1)
        diff = r + s[...,None]*u - t[...,None]*v
        best = min(best, np.where(interior, dot(diff,diff), np.inf).min())
    return best


class Surface:
    def __init__(self, triangles):
        self.tri = triangles
        self.lo = triangles.min(axis=1)
        self.hi = triangles.max(axis=1)
        self.box = self.lo.min(axis=0), self.hi.max(axis=0)
        self.children = None

    def split(self):
        if self.children is None:
            axis = np.argmax(self.box[1]-self.box[0])
            k = len(self.tri)//2
            order = np.argpartition(self.lo[:,axis]+self.hi[:,axis], k)
            self.children = Surface(self.tri[order[:k]]), Surface(self.tri[order[k:]])
            self.tri = self.lo = self.hi = None
        return self.children

    def leaf(self):
        return self.children is None and len(self.tri) <= 48


def within(left, right, threshold, budget):
    """Threshold test with shared scene limits. Fail explicitly on incomplete analysis."""
    stack = [(left,right)]
    squared = threshold*threshold
    while stack:
        a,b = stack.pop()
        budget[0] -= 1
        if budget[0] < 0:
            raise ValueError('Слишком сложная сборка. Проверь стык отдельно в CAD.')
        if np.any(a.box[0]-b.box[1] > threshold) or np.any(b.box[0]-a.box[1] > threshold):
            continue
        if not a.leaf() or not b.leaf():
            if a.leaf() or (not b.leaf() and np.ptp(a.box,axis=0).max() < np.ptp(b.box,axis=0).max()):
                a,b = b,a
            stack.extend((child,b) for child in a.split())
            continue
        gap = np.maximum(0, np.maximum(a.lo[:,None]-b.hi, b.lo-a.hi[:,None]))
        i,j = np.nonzero(dot(gap,gap) <= squared)
        if not len(i):
            continue
        budget[1] -= len(i)
        if budget[1] < 0:
            raise ValueError('Исчерпан предел проверки граней. Проверь стык отдельно в CAD.')
        if distance_squared(a.tri[i], b.tri[j]) <= squared:
            return True
    return False
