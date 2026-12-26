// CSR-WO-3005a: the cage's launcher, the ExecStart of clearseal-cage@.service in front of the caged program. systemd
// filters a system call by its number only; this adds one filter that checks arguments, for the three kernel routes
// the unit alone leaves open (CSR-WO-3002's stated limits): lock memory the run's memory limit is not charged for,
// classic socket-filter memory and the host's shared compiled-filter budget, and protocol-module autoload. The budget
// is also spent by seccomp filters a program installs on itself, which systemd's filter allows (@system-service holds
// @default, which holds @sandbox and its seccomp(2); prctl is in @process): this filter denies those too.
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
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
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
_Static_assert(F_SETLK == 6 && F_SETLKW == 7 && F_OFD_SETLK == 37 && F_OFD_SETLKW == 38, "lock commands");
_Static_assert(SOL_SOCKET == 1 && SO_ATTACH_FILTER == 26 && SO_ATTACH_BPF == 50, "socket options");
_Static_assert(SO_ATTACH_REUSEPORT_CBPF == 51 && SO_ATTACH_REUSEPORT_EBPF == 52, "reuseport options");
_Static_assert(AF_UNIX == 1, "AF_UNIX");
_Static_assert(offsetof(struct seccomp_data, nr) == 0 && offsetof(struct seccomp_data, arch) == 4, "seccomp_data");
_Static_assert(offsetof(struct seccomp_data, args) == 16, "seccomp_data args");

// A load of a 32-bit word of the call's data. An argument is loaded by its low word only: the kernel takes the
// fcntl command, the setsockopt level and option name, the prctl option and the socket family as 32-bit ints, so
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
    // fcntl: the byte-range and open-file-description lock commands.
    /*  6 */ IF_EQ(__NR_fcntl, 0, 7),                              // fcntl: 7; else 14
    /*  7 */ LOAD(ARG(1)),
    /*  8 */ IF_EQ(F_SETLK, 4, 0),                                 // 13
    /*  9 */ IF_EQ(F_SETLKW, 3, 0),                                // 13
    /* 10 */ IF_EQ(F_OFD_SETLK, 2, 0),                             // 13
    /* 11 */ IF_EQ(F_OFD_SETLKW, 1, 0),                            // 13; any other command: 12
    /* 12 */ ALLOW,
    /* 13 */ DENY(EPERM),
    // flock: every call.
    /* 14 */ IF_EQ(__NR_flock, 0, 1),                              // flock: 15; else 16
    /* 15 */ DENY(EPERM),
    // setsockopt: the socket-filter options, at SOL_SOCKET.
    /* 16 */ IF_EQ(__NR_setsockopt, 0, 9),                         // setsockopt: 17; else 26
    /* 17 */ LOAD(ARG(1)),
    /* 18 */ IF_EQ(SOL_SOCKET, 0, 5),                              // SOL_SOCKET: 19; any other level: 24
    /* 19 */ LOAD(ARG(2)),
    /* 20 */ IF_EQ(SO_ATTACH_FILTER, 4, 0),                        // 25
    /* 21 */ IF_EQ(SO_ATTACH_BPF, 3, 0),                           // 25
    /* 22 */ IF_EQ(SO_ATTACH_REUSEPORT_CBPF, 2, 0),                // 25
    /* 23 */ IF_EQ(SO_ATTACH_REUSEPORT_EBPF, 1, 0),                // 25; any other option: 24
    /* 24 */ ALLOW,
    /* 25 */ DENY(EPERM),
    // seccomp, and prctl's PR_SET_SECCOMP: no filter of the program's own, which would spend the same budget.
    /* 26 */ IF_EQ(__NR_seccomp, 0, 1),                            // seccomp: 27; else 28
    /* 27 */ DENY(EPERM),
    /* 28 */ IF_EQ(__NR_prctl, 0, 4),                              // prctl: 29; else 33
    /* 29 */ LOAD(ARG(0)),
    /* 30 */ IF_EQ(PR_SET_SECCOMP, 1, 0),                          // 32; any other option: 31
    /* 31 */ ALLOW,
    /* 32 */ DENY(EPERM),
    // socketpair and socket: AF_UNIX only.
    /* 33 */ IF_EQ(__NR_socketpair, 1, 0),                         // 35
    /* 34 */ IF_EQ(__NR_socket, 0, 3),                             // socket: 35; any other call: 38
    /* 35 */ LOAD(ARG(0)),
    /* 36 */ IF_EQ(AF_UNIX, 1, 0),                                 // AF_UNIX: 38; any other family: 37
    /* 37 */ DENY(EAFNOSUPPORT),
    /* 38 */ ALLOW,
};
_Static_assert(sizeof FILTER / sizeof FILTER[0] == 39, "the filter is the 39 instructions listed");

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
