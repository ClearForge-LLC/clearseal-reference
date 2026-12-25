#!/bin/sh
# CSR-WO-3002 R1-15: the cage job's counting helper for a piped core_pattern. The CI job installs it root-owned, and
# the real test points kernel.core_pattern at it for one crash: the kernel then runs it as root on the host, once per
# core dump, outside every limit of the run. It records the crashing process's pid (%P) and drains the dump.
printf '%s\n' "$1" >> /run/clearseal-cage-cores
exec cat > /dev/null
