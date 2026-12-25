---
tags: [os]
---

# Virtual Memory

Each process has its own address space, mapped to physical frames by page tables. x86-64 uses four levels, so a TLB miss can cost four memory accesses.

A page fault traps to the kernel, which loads the page or kills the process. Copy-on-write makes `fork` cheap.
