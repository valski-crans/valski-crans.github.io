"""Assemble les tuiles swissALTI3D (2 m) en une grille d'altitudes .npy.

Usage : python3 relief.py DOSSIER_TUILES sortie.npy
Zone : E 2'598'000-2'610'000, N 1'126'000-1'138'000 (LV95), soit 12 x 12 km.
"""
import sys, glob
import numpy as np
import rasterio
from rasterio.merge import merge

E0, N0, E1, N1 = 2598000, 1126000, 2610000, 1138000
srcs = [rasterio.open(p) for p in sorted(glob.glob(sys.argv[1] + '/*.tif'))]
arr, tr = merge(srcs, bounds=(E0, N0, E1, N1), res=2)
z = arr[0].astype(np.float32)  # ligne 0 = nord
print(z.shape, float(z.min()), float(z.max()))
np.save(sys.argv[2], z)
