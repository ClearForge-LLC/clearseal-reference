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
#include <linux/fscrypt.h>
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
_Static_assert(F_NOTIFY == 1026, "the directory-notice command");
_Static_assert(__NR_rt_sigqueueinfo == 129 && __NR_rt_tgsigqueueinfo == 297, "the signal-queueing calls");
_Static_assert(FS_IOC_ADD_ENCRYPTION_KEY == 0xc0506617, "the encryption-key ioctl");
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
    /*  1 */ IF_EQ(AUDIT_ARCH_X86_64, 1, 0),                      // x86-64: 3; any other: 2
    /*  2 */ KILL,
    /*  3 */ LOAD(offsetof(struct seccomp_data, nr)),
    /*  4 */ BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, __X32_SYSCALL_BIT, 0, 1), // the x32 entry points: 5; native: 6
    /*  5 */ KILL,
    // By number, every call: flock; seccomp (a filter of the program's own, the compiled-filter budget again); the
    // extended-attribute setters (a POSIX ACL is kept in kernel memory for the inode's life, not charged); the
    // memory-policy setters (a shared mapping's policies are kept per range in its inode, not charged); io_setup
    // (the host's shared native-AIO budget); inotify's two constructors (an instance is counted against the host
    // root user's budget, the owner of the run's user namespace); listen (a connection queued on a listener holds
    // kernel memory the run is not charged for after its client has gone); and the two calls that queue a signal
    // with any code a program names (an ordinary signal queued to itself that way passes the pending-signal limit
    // and is still counted against the host root user's budget, once in every thread).
    /*  6 */ IF_EQ(__NR_flock, 14, 0),                            // 21
    /*  7 */ IF_EQ(__NR_seccomp, 13, 0),                          // 21
    /*  8 */ IF_EQ(__NR_setxattr, 12, 0),                         // 21
    /*  9 */ IF_EQ(__NR_lsetxattr, 11, 0),                        // 21
    /* 10 */ IF_EQ(__NR_fsetxattr, 10, 0),                        // 21
    /* 11 */ IF_EQ(__NR_setxattrat, 9, 0),                        // 21
    /* 12 */ IF_EQ(__NR_mbind, 8, 0),                             // 21
    /* 13 */ IF_EQ(__NR_set_mempolicy, 7, 0),                     // 21
    /* 14 */ IF_EQ(__NR_set_mempolicy_home_node, 6, 0),           // 21
    /* 15 */ IF_EQ(__NR_io_setup, 5, 0),                          // 21
    /* 16 */ IF_EQ(__NR_inotify_init, 4, 0),                      // 21
    /* 17 */ IF_EQ(__NR_inotify_init1, 3, 0),                     // 21
    /* 18 */ IF_EQ(__NR_listen, 2, 0),                            // 21
    /* 19 */ IF_EQ(__NR_rt_sigqueueinfo, 1, 0),                   // 21
    /* 20 */ IF_EQ(__NR_rt_tgsigqueueinfo, 0, 1),                 // rt_tgsigqueueinfo: 21; any other call: 22
    /* 21 */ DENY(EPERM),
    // fcntl: the byte-range and open-file-description lock commands, leases and delegations, and the owner, signal
    // and directory-notice commands (each gives the open file an owner record the run is not charged for; a mapping
    // keeps a file's after the descriptor is closed).
    /* 22 */ IF_EQ(__NR_fcntl, 0, 13),                            // fcntl: 23; else 36
    /* 23 */ LOAD(ARG(1)),
    /* 24 */ IF_EQ(F_SETLK, 10, 0),                               // 35
    /* 25 */ IF_EQ(F_SETLKW, 9, 0),                               // 35
    /* 26 */ IF_EQ(F_OFD_SETLK, 8, 0),                            // 35
    /* 27 */ IF_EQ(F_OFD_SETLKW, 7, 0),                           // 35
    /* 28 */ IF_EQ(F_SETLEASE, 6, 0),                             // 35
    /* 29 */ IF_EQ(CLEARSEAL_F_SETDELEG, 5, 0),                   // 35
    /* 30 */ IF_EQ(F_SETOWN, 4, 0),                               // 35
    /* 31 */ IF_EQ(F_SETOWN_EX, 3, 0),                            // 35
    /* 32 */ IF_EQ(F_SETSIG, 2, 0),                               // 35
    /* 33 */ IF_EQ(F_NOTIFY, 1, 0),                               // 35; any other command: 34
    /* 34 */ ALLOW,
    /* 35 */ DENY(EPERM),
    // ioctl: the bridging and VLAN commands, which any socket hands to their modules' hooks, asking for the module
    // when it is not loaded, with no capability check before the request; the owner commands' siblings; FIOASYNC,
    // whose allocation is charged to the run, denied with them so the owner and signal commands are one set; and
    // adding a file-system encryption key, which an unprivileged caller may do on a file system that has the feature,
    // kept on the host's super block after the run, not charged to it.
    /* 36 */ IF_EQ(__NR_ioctl, 0, 15),                            // ioctl: 37; else 52
    /* 37 */ LOAD(ARG(1)),
    /* 38 */ IF_EQ(SIOCGIFBR, 12, 0),                             // 51
    /* 39 */ IF_EQ(SIOCSIFBR, 11, 0),                             // 51
    /* 40 */ IF_EQ(SIOCBRADDBR, 10, 0),                           // 51
    /* 41 */ IF_EQ(SIOCBRDELBR, 9, 0),                            // 51
    /* 42 */ IF_EQ(SIOCBRADDIF, 8, 0),                            // 51
    /* 43 */ IF_EQ(SIOCBRDELIF, 7, 0),                            // 51
    /* 44 */ IF_EQ(SIOCGIFVLAN, 6, 0),                            // 51
    /* 45 */ IF_EQ(SIOCSIFVLAN, 5, 0),                            // 51
    /* 46 */ IF_EQ(FIOSETOWN, 4, 0),                              // 51
    /* 47 */ IF_EQ(SIOCSPGRP, 3, 0),                              // 51
    /* 48 */ IF_EQ(FIOASYNC, 2, 0),                               // 51
    /* 49 */ IF_EQ(FS_IOC_ADD_ENCRYPTION_KEY, 1, 0),              // 51; any other command: 50
    /* 50 */ ALLOW,
    /* 51 */ DENY(EPERM),
    // setsockopt: the socket-filter options, at SOL_SOCKET.
    /* 52 */ IF_EQ(__NR_setsockopt, 0, 9),                        // setsockopt: 53; else 62
    /* 53 */ LOAD(ARG(1)),
    /* 54 */ IF_EQ(SOL_SOCKET, 0, 5),                             // SOL_SOCKET: 55; any other level: 60
    /* 55 */ LOAD(ARG(2)),
    /* 56 */ IF_EQ(SO_ATTACH_FILTER, 4, 0),                       // 61
    /* 57 */ IF_EQ(SO_ATTACH_BPF, 3, 0),                          // 61
    /* 58 */ IF_EQ(SO_ATTACH_REUSEPORT_CBPF, 2, 0),               // 61
    /* 59 */ IF_EQ(SO_ATTACH_REUSEPORT_EBPF, 1, 0),               // 61; any other option: 60
    /* 60 */ ALLOW,
    /* 61 */ DENY(EPERM),
    // prctl's PR_SET_SECCOMP (no filter of the program's own) and PR_SET_VMA (a name kept per mapping in kernel
    // memory the run's limit is not charged for).
    /* 62 */ IF_EQ(__NR_prctl, 0, 5),                             // prctl: 63; else 68
    /* 63 */ LOAD(ARG(0)),
    /* 64 */ IF_EQ(PR_SET_SECCOMP, 2, 0),                         // 67
    /* 65 */ IF_EQ(PR_SET_VMA, 1, 0),                             // 67; any other option: 66
    /* 66 */ ALLOW,
    /* 67 */ DENY(EPERM),
    // socketpair and socket: AF_UNIX only.
    /* 68 */ IF_EQ(__NR_socketpair, 1, 0),                        // 70
    /* 69 */ IF_EQ(__NR_socket, 0, 3),                            // socket: 70; any other call: 73
    /* 70 */ LOAD(ARG(0)),
    /* 71 */ IF_EQ(AF_UNIX, 1, 0),                                // AF_UNIX: 73; any other family: 72
    /* 72 */ DENY(EAFNOSUPPORT),
    /* 73 */ ALLOW,
};
_Static_assert(sizeof FILTER / sizeof FILTER[0] == 74, "the filter is the 74 instructions listed");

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
