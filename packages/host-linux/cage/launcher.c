// CSR-WO-3005a: the cage's launcher, the ExecStart of clearseal-cage@.service in front of the caged program. systemd
// filters a system call by its number only; this adds one filter that checks arguments, for the three kernel routes
// the unit alone leaves open (CSR-WO-3002's stated limits): lock memory the run's memory limit is not charged for,
// classic socket-filter memory and the host's shared compiled-filter budget, and protocol-module autoload. The budget
// is also spent by seccomp filters a program installs on itself, which systemd's filter allows (@system-service holds
// @default, which holds @sandbox and its seccomp(2); prctl is in @process): this filter denies those too.
// Every deny the cage adds beyond systemd's groups is here, in one reviewed place, each block with its reason.
//
// What it does, and nothing else:
//   1. takes the program to run, and its arguments, from its own argument vector (which only the shipped unit sets),
//      and nothing from its environment or its input;
//   2. refuses unless NoNewPrivs is already set (the unit sets it), since a filter may only be installed under it;
//   3. installs the one fixed filter below, by prctl(2), before which no filter of its own denies that;
//   4. execve(2)s the program with an empty environment.
// On any failure it exits non-zero before the program runs: no completion frame comes back, and the client refuses.
//
// The filter is installed in addition to systemd's, never instead: stacked filters each judge every call and the
// strictest result wins, so this one allowing a call defers to systemd's, and it cannot widen what systemd denies.
// x86-64 only (the cage is measured there only, CAGE-13). No library, no configuration, no flag that changes the filter.

#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <asm/ioctls.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <linux/sockios.h>
#include <stddef.h>
#include <stdio.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>

#if !defined(__x86_64__) || defined(__ILP32__)
#error "the cage's launcher is for x86-64 only"
#endif

// Every number the filter compares, as the x86-64 kernel defines it: a header that said otherwise stops the build.
_Static_assert(AUDIT_ARCH_X86_64 == 0xC000003EU, "AUDIT_ARCH_X86_64");
_Static_assert(__X32_SYSCALL_BIT == 0x40000000, "__X32_SYSCALL_BIT");
_Static_assert(__NR_socket == 41 && __NR_socketpair == 53 && __NR_setsockopt == 54, "socket call numbers");
_Static_assert(__NR_fcntl == 72 && __NR_flock == 73, "lock call numbers");
_Static_assert(__NR_prctl == 157 && __NR_seccomp == 317 && PR_SET_SECCOMP == 22, "seccomp filter calls");
_Static_assert(PR_SET_VMA == 0x53564d41, "the mapping-name option");
// setxattrat is new in 6.13: a C library whose kernel headers are older does not name it.
#ifndef __NR_setxattrat
#define __NR_setxattrat 463
#endif
_Static_assert(__NR_setxattr == 188 && __NR_lsetxattr == 189 && __NR_fsetxattr == 190 && __NR_setxattrat == 463, "setxattr calls");
_Static_assert(__NR_inotify_init == 253 && __NR_inotify_init1 == 294 && __NR_listen == 50, "inotify and listen");
_Static_assert(F_SETOWN == 8 && F_SETOWN_EX == 15 && F_SETSIG == 10, "owner and signal commands");
_Static_assert(FIOSETOWN == 0x8901 && SIOCSPGRP == 0x8902 && FIOASYNC == 0x5452, "owner and signal ioctls");
_Static_assert(__NR_mbind == 237 && __NR_set_mempolicy == 238 && __NR_set_mempolicy_home_node == 450, "memory policy calls");
_Static_assert(__NR_io_setup == 206 && __NR_ioctl == 16, "io_setup and ioctl");
_Static_assert(F_SETLK == 6 && F_SETLKW == 7 && F_OFD_SETLK == 37 && F_OFD_SETLKW == 38, "lock commands");
// The delegation command (the kernel's uapi fcntl.h, F_LINUX_SPECIFIC_BASE + 16) is not in the C library's header.
#define CLEARSEAL_F_SETDELEG 1040
_Static_assert(F_SETLEASE == 1024 && CLEARSEAL_F_SETDELEG == F_SETLEASE + 16, "the lease and delegation commands");
#ifdef F_SETDELEG
_Static_assert(F_SETDELEG == CLEARSEAL_F_SETDELEG, "the delegation command");
#endif
_Static_assert(SIOCGIFBR == 0x8940 && SIOCSIFBR == 0x8941 && SIOCGIFVLAN == 0x8982 && SIOCSIFVLAN == 0x8983, "bridge and VLAN ioctls");
_Static_assert(SIOCBRADDBR == 0x89a0 && SIOCBRDELBR == 0x89a1 && SIOCBRADDIF == 0x89a2 && SIOCBRDELIF == 0x89a3, "bridge ioctls");
_Static_assert(SOL_SOCKET == 1 && SO_ATTACH_FILTER == 26 && SO_ATTACH_BPF == 50, "socket options");
_Static_assert(SO_ATTACH_REUSEPORT_CBPF == 51 && SO_ATTACH_REUSEPORT_EBPF == 52, "reuseport options");
_Static_assert(AF_UNIX == 1, "AF_UNIX");
_Static_assert(offsetof(struct seccomp_data, nr) == 0 && offsetof(struct seccomp_data, arch) == 4, "seccomp_data");
_Static_assert(offsetof(struct seccomp_data, args) == 16, "seccomp_data args");

// A load of a 32-bit word of the call's data. An argument is loaded by its low word only: the kernel takes the
// fcntl command, the ioctl command, the setsockopt level and option name, the prctl option and the socket family as 32-bit ints, so
// high bits set in the register change nothing it does. A filter that also compared the high word would let them through.
#define LOAD(off) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, (off))
#define ARG(i) (offsetof(struct seccomp_data, args) + 8 * (i))
#define IF_EQ(k, jt, jf) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (k), (jt), (jf))
#define RET(v) BPF_STMT(BPF_RET | BPF_K, (v))
#define KILL RET(SECCOMP_RET_KILL_PROCESS)
#define ALLOW RET(SECCOMP_RET_ALLOW)
#define DENY(e) RET(SECCOMP_RET_ERRNO | (e))

// Jump offsets count from the next instruction; each target is written beside its jump.
static struct sock_filter FILTER[] = {
    /*  0 */ LOAD(offsetof(struct seccomp_data, arch)),
    /*  1 */ IF_EQ(AUDIT_ARCH_X86_64, 1, 0),                       // x86-64: 3; any other: 2
    /*  2 */ KILL,
    /*  3 */ LOAD(offsetof(struct seccomp_data, nr)),
    /*  4 */ BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, __X32_SYSCALL_BIT, 0, 1), // the x32 entry points: 5; native: 6
    /*  5 */ KILL,
    // By number, every call: flock; seccomp (a filter of the program's own, the compiled-filter budget again); the
    // extended-attribute setters (a POSIX ACL is kept in kernel memory for the inode's life, not charged); the
    // memory-policy setters (a shared mapping's policies are kept per range in its inode, not charged); io_setup
    // (the host's shared native-AIO budget); inotify's two constructors (an instance is counted against the host
    // root user's budget, the owner of the run's user namespace); listen (a connection queued on a listener holds
    // kernel memory the run is not charged for after its client has gone).
    /*  6 */ IF_EQ(__NR_flock, 12, 0),                             // 19
    /*  7 */ IF_EQ(__NR_seccomp, 11, 0),                           // 19
    /*  8 */ IF_EQ(__NR_setxattr, 10, 0),                          // 19
    /*  9 */ IF_EQ(__NR_lsetxattr, 9, 0),                          // 19
    /* 10 */ IF_EQ(__NR_fsetxattr, 8, 0),                          // 19
    /* 11 */ IF_EQ(__NR_setxattrat, 7, 0),                         // 19
    /* 12 */ IF_EQ(__NR_mbind, 6, 0),                              // 19
    /* 13 */ IF_EQ(__NR_set_mempolicy, 5, 0),                      // 19
    /* 14 */ IF_EQ(__NR_set_mempolicy_home_node, 4, 0),            // 19
    /* 15 */ IF_EQ(__NR_io_setup, 3, 0),                           // 19
    /* 16 */ IF_EQ(__NR_inotify_init, 2, 0),                       // 19
    /* 17 */ IF_EQ(__NR_inotify_init1, 1, 0),                      // 19
    /* 18 */ IF_EQ(__NR_listen, 0, 1),                             // listen: 19; any other call: 20
    /* 19 */ DENY(EPERM),
    // fcntl: the byte-range and open-file-description lock commands, leases and delegations, and the owner and
    // signal commands (each gives the open file an owner record the run is not charged for, which a mapping keeps
    // after the descriptor is closed).
    /* 20 */ IF_EQ(__NR_fcntl, 0, 12),                             // fcntl: 21; else 33
    /* 21 */ LOAD(ARG(1)),
    /* 22 */ IF_EQ(F_SETLK, 9, 0),                                 // 32
    /* 23 */ IF_EQ(F_SETLKW, 8, 0),                                // 32
    /* 24 */ IF_EQ(F_OFD_SETLK, 7, 0),                             // 32
    /* 25 */ IF_EQ(F_OFD_SETLKW, 6, 0),                            // 32
    /* 26 */ IF_EQ(F_SETLEASE, 5, 0),                              // 32
    /* 27 */ IF_EQ(CLEARSEAL_F_SETDELEG, 4, 0),                    // 32
    /* 28 */ IF_EQ(F_SETOWN, 3, 0),                                // 32
    /* 29 */ IF_EQ(F_SETOWN_EX, 2, 0),                             // 32
    /* 30 */ IF_EQ(F_SETSIG, 1, 0),                                // 32; any other command: 31
    /* 31 */ ALLOW,
    /* 32 */ DENY(EPERM),
    // ioctl: the bridging and VLAN commands, which any socket hands to their modules' hooks, asking for the module
    // when it is not loaded, with no capability check before the request; and fcntl's owner and signal commands'
    // siblings.
    /* 33 */ IF_EQ(__NR_ioctl, 0, 14),                             // ioctl: 34; else 48
    /* 34 */ LOAD(ARG(1)),
    /* 35 */ IF_EQ(SIOCGIFBR, 11, 0),                              // 47
    /* 36 */ IF_EQ(SIOCSIFBR, 10, 0),                              // 47
    /* 37 */ IF_EQ(SIOCBRADDBR, 9, 0),                             // 47
    /* 38 */ IF_EQ(SIOCBRDELBR, 8, 0),                             // 47
    /* 39 */ IF_EQ(SIOCBRADDIF, 7, 0),                             // 47
    /* 40 */ IF_EQ(SIOCBRDELIF, 6, 0),                             // 47
    /* 41 */ IF_EQ(SIOCGIFVLAN, 5, 0),                             // 47
    /* 42 */ IF_EQ(SIOCSIFVLAN, 4, 0),                             // 47
    /* 43 */ IF_EQ(FIOSETOWN, 3, 0),                               // 47
    /* 44 */ IF_EQ(SIOCSPGRP, 2, 0),                               // 47
    /* 45 */ IF_EQ(FIOASYNC, 1, 0),                                // 47; any other command: 46
    /* 46 */ ALLOW,
    /* 47 */ DENY(EPERM),
    // setsockopt: the socket-filter options, at SOL_SOCKET.
    /* 48 */ IF_EQ(__NR_setsockopt, 0, 9),                         // setsockopt: 49; else 58
    /* 49 */ LOAD(ARG(1)),
    /* 50 */ IF_EQ(SOL_SOCKET, 0, 5),                              // SOL_SOCKET: 51; any other level: 56
    /* 51 */ LOAD(ARG(2)),
    /* 52 */ IF_EQ(SO_ATTACH_FILTER, 4, 0),                        // 57
    /* 53 */ IF_EQ(SO_ATTACH_BPF, 3, 0),                           // 57
    /* 54 */ IF_EQ(SO_ATTACH_REUSEPORT_CBPF, 2, 0),                // 57
    /* 55 */ IF_EQ(SO_ATTACH_REUSEPORT_EBPF, 1, 0),                // 57; any other option: 56
    /* 56 */ ALLOW,
    /* 57 */ DENY(EPERM),
    // prctl's PR_SET_SECCOMP (no filter of the program's own) and PR_SET_VMA (a name kept per mapping in kernel
    // memory the run's limit is not charged for).
    /* 58 */ IF_EQ(__NR_prctl, 0, 5),                              // prctl: 59; else 64
    /* 59 */ LOAD(ARG(0)),
    /* 60 */ IF_EQ(PR_SET_SECCOMP, 2, 0),                          // 63
    /* 61 */ IF_EQ(PR_SET_VMA, 1, 0),                              // 63; any other option: 62
    /* 62 */ ALLOW,
    /* 63 */ DENY(EPERM),
    // socketpair and socket: AF_UNIX only.
    /* 64 */ IF_EQ(__NR_socketpair, 1, 0),                         // 66
    /* 65 */ IF_EQ(__NR_socket, 0, 3),                             // socket: 66; any other call: 69
    /* 66 */ LOAD(ARG(0)),
    /* 67 */ IF_EQ(AF_UNIX, 1, 0),                                 // AF_UNIX: 69; any other family: 68
    /* 68 */ DENY(EAFNOSUPPORT),
    /* 69 */ ALLOW,
};
_Static_assert(sizeof FILTER / sizeof FILTER[0] == 70, "the filter is the 70 instructions listed");

static int fail(int code, const char *what) {
  // The unit sends standard error to null; this is for a run by hand or a test.
  fprintf(stderr, "clearseal-cage launcher: %s\n", what);
  return code;
}

int main(int argc, char **argv) {
  if (argc < 2) return fail(64, "no program to run");
  if (prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0) != 1) return fail(65, "NoNewPrivs is not set");
  struct sock_fprog prog = {.len = (unsigned short)(sizeof FILTER / sizeof FILTER[0]), .filter = FILTER};
  if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &prog, 0, 0) != 0) return fail(66, "the filter could not be installed");
  char *empty[] = {NULL};
  execve(argv[1], &argv[1], empty);
  return fail(67, "the program could not be run");
}
