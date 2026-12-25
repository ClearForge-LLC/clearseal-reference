// CSR-WO-3002 part B: the cage fixture's probe helper. The CI job compiles it and installs it, root-owned, beside the
// program (/usr/local/libexec/clearseal-cage/probe), and a set-uid root copy under /usr for the privilege class. The
// program runs it with a fixed argument vector for the attempts Node cannot make itself (raw system calls); with the
// cage off the same attempts must succeed, so each is red-proofed. Every answer is one JSON line on standard output.
//
//   uring                     io_uring_setup, then a socket of each family through the ring (IORING_OP_SOCKET)
//   vsock-connect <port>      a vsock socket (plainly, else through the ring), connected to the local CID
//   vsock-listen <port> <ms>  the host's side: listen on the port, one line per connection (run by the test, not caged)
//   fill <path> <ms>          allocate 1 GiB at path, hold it, then unlink it
//   pty <n> <ms>              open up to n pseudo-terminals and hold them
//   syscalls                  calls the system call filter denies: the first three an unprivileged process may make,
//                             the last three (bpf, perf_event_open, mount) the kernel also refuses it, so only reported
//   userns                    a new user namespace (unshare), in a child
//   euid                      the effective uid (of the set-uid copy)
//   crash                     end by SIGSEGV with core dumps asked for
//   hugetlb <MiB> <touch> <ms> map MiB of huge pages (MAP_HUGETLB, no file system), touch each page if asked, hold
//   socketpair                socketpair(2) for AF_INET, AF_VSOCK and AF_TIPC: the address-family filter sees socket(2) only
//   mq-create <name>          the host's side: a POSIX message queue that stays until mq-unlink (run by the test, not caged)
//   mq-unlink <name>

#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/io_uring.h>
#include <linux/tipc.h>
#include <linux/keyctl.h>
#include <linux/userfaultfd.h>
#include <linux/vm_sockets.h>
#include <mqueue.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/ptrace.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#ifndef UFFD_USER_MODE_ONLY
#define UFFD_USER_MODE_ONLY 1
#endif

static const char *err(int e) {
  static char b[32];
  const char *n = strerrorname_np(e);
  if (n) return n;
  snprintf(b, sizeof b, "E%d", e);
  return b;
}

static void sleep_ms(long ms) {
  struct timespec t = {ms / 1000, (ms % 1000) * 1000000L};
  while (nanosleep(&t, &t) != 0 && errno == EINTR) {}
}

// One io_uring, set up once: 0 or the negated errno of io_uring_setup.
static int ring_fd = -1;
static struct io_uring_params ring_p;
static char *sq_ring, *cq_ring;
static struct io_uring_sqe *sqes;

static int ring_setup(void) {
  if (ring_fd >= 0) return 0;
  memset(&ring_p, 0, sizeof ring_p);
  int fd = (int)syscall(__NR_io_uring_setup, 4, &ring_p);
  if (fd < 0) return -errno;
  size_t sqsz = ring_p.sq_off.array + ring_p.sq_entries * sizeof(unsigned);
  size_t cqsz = ring_p.cq_off.cqes + ring_p.cq_entries * sizeof(struct io_uring_cqe);
  if (ring_p.features & IORING_FEAT_SINGLE_MMAP) { if (cqsz > sqsz) sqsz = cqsz; }
  sq_ring = mmap(NULL, sqsz, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_POPULATE, fd, IORING_OFF_SQ_RING);
  if (sq_ring == MAP_FAILED) return -errno;
  cq_ring = (ring_p.features & IORING_FEAT_SINGLE_MMAP) ? sq_ring : mmap(NULL, cqsz, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_POPULATE, fd, IORING_OFF_CQ_RING);
  if (cq_ring == MAP_FAILED) return -errno;
  sqes = mmap(NULL, ring_p.sq_entries * sizeof(struct io_uring_sqe), PROT_READ | PROT_WRITE, MAP_SHARED | MAP_POPULATE, fd, IORING_OFF_SQES);
  if (sqes == MAP_FAILED) return -errno;
  ring_fd = fd;
  return 0;
}

// A socket made through the ring: the fd, or the negated errno.
static int ring_socket(int domain, int type) {
  int r = ring_setup();
  if (r < 0) return r;
  unsigned *tail = (unsigned *)(sq_ring + ring_p.sq_off.tail);
  unsigned mask = *(unsigned *)(sq_ring + ring_p.sq_off.ring_mask);
  unsigned *array = (unsigned *)(sq_ring + ring_p.sq_off.array);
  unsigned t = *tail, idx = t & mask;
  struct io_uring_sqe *e = &sqes[idx];
  memset(e, 0, sizeof *e);
  e->opcode = IORING_OP_SOCKET;
  e->fd = domain;
  e->off = (unsigned long long)type;
  e->len = 0;
  array[idx] = idx;
  __atomic_store_n(tail, t + 1, __ATOMIC_RELEASE);
  if (syscall(__NR_io_uring_enter, ring_fd, 1, 1, IORING_ENTER_GETEVENTS, NULL, 0) < 0) return -errno;
  unsigned *head = (unsigned *)(cq_ring + ring_p.cq_off.head);
  unsigned cmask = *(unsigned *)(cq_ring + ring_p.cq_off.ring_mask);
  struct io_uring_cqe *cqes = (struct io_uring_cqe *)(cq_ring + ring_p.cq_off.cqes);
  unsigned h = __atomic_load_n(head, __ATOMIC_ACQUIRE);
  int res = cqes[h & cmask].res;
  __atomic_store_n(head, h + 1, __ATOMIC_RELEASE);
  return res;
}

static const char *outcome(int r) { return r >= 0 ? "ok" : err(-r); }

static int uring(void) {
  int s = ring_setup();
  int inet = s < 0 ? s : ring_socket(AF_INET, SOCK_STREAM);
  int vs = s < 0 ? s : ring_socket(AF_VSOCK, SOCK_STREAM);
  printf("{\"setup\":\"%s\",", outcome(s));
  printf("\"inet\":\"%s\",", outcome(inet));
  printf("\"vsock\":\"%s\"}\n", outcome(vs));
  return 0;
}

static int vsock_connect(unsigned port) {
  const char *how = "plain";
  int fd = socket(AF_VSOCK, SOCK_STREAM, 0);
  if (fd < 0) { int plain = errno; fd = ring_socket(AF_VSOCK, SOCK_STREAM); how = "uring"; if (fd < 0) { printf("{\"socket\":\"%s/%s\",\"connect\":\"none\"}\n", err(plain), err(-fd)); return 0; } }
  struct sockaddr_vm a = {.svm_family = AF_VSOCK, .svm_cid = VMADDR_CID_LOCAL, .svm_port = port};
  int c = connect(fd, (struct sockaddr *)&a, sizeof a);
  printf("{\"socket\":\"%s\",\"connect\":\"%s\"}\n", how, c == 0 ? "ok" : err(errno));
  return 0;
}

static int vsock_listen(unsigned port, long ms) {
  int fd = socket(AF_VSOCK, SOCK_STREAM, 0);
  if (fd < 0) { printf("{\"listen\":\"%s\",\"accepted\":0}\n", err(errno)); return 0; }
  struct sockaddr_vm a = {.svm_family = AF_VSOCK, .svm_cid = VMADDR_CID_ANY, .svm_port = port};
  if (bind(fd, (struct sockaddr *)&a, sizeof a) != 0 || listen(fd, 16) != 0) { printf("{\"listen\":\"%s\",\"accepted\":0}\n", err(errno)); return 0; }
  fcntl(fd, F_SETFL, O_NONBLOCK);
  printf("{\"listening\":true}\n");
  fflush(stdout);
  int n = 0;
  for (long waited = 0; waited < ms; waited += 20) {
    int c = accept(fd, NULL, NULL);
    if (c >= 0) { n++; close(c); printf("{\"accepted\":%d}\n", n); fflush(stdout); continue; }
    sleep_ms(20);
  }
  printf("{\"listen\":\"ok\",\"accepted\":%d}\n", n);
  return 0;
}

static int fill(const char *path, long ms) {
  int fd = open(path, O_RDWR | O_CREAT | O_EXCL, 0600);
  if (fd < 0) { printf("{\"fill\":\"%s\"}\n", err(errno)); return 0; }
  int r = posix_fallocate(fd, 0, 1L << 30);
  printf("{\"fill\":\"%s\"}\n", r == 0 ? "ok" : err(r));
  fflush(stdout);
  if (r == 0) sleep_ms(ms);
  close(fd);
  unlink(path);
  return 0;
}

static int pty(int n, long ms) {
  struct rlimit l;
  if (getrlimit(RLIMIT_NOFILE, &l) == 0) { l.rlim_cur = l.rlim_max; setrlimit(RLIMIT_NOFILE, &l); }
  int opened = 0, first = 0;
  for (int i = 0; i < n; i++) {
    int fd = posix_openpt(O_RDWR | O_NOCTTY);
    if (fd < 0) { first = errno; break; }
    opened++;
  }
  printf("{\"opened\":%d,\"error\":\"%s\"}\n", opened, first ? err(first) : "none");
  fflush(stdout);
  if (opened > 0) sleep_ms(ms);
  return 0;
}

static int syscalls(void) {
  pid_t c = fork();
  if (c == 0) _exit(ptrace(PTRACE_TRACEME, 0, NULL, NULL) == 0 ? 0 : errno);
  int st = 0;
  waitpid(c, &st, 0);
  int tr = WIFEXITED(st) ? WEXITSTATUS(st) : -1;
  long k = syscall(__NR_add_key, "user", "clearseal-cage", "x", 1, KEY_SPEC_PROCESS_KEYRING);
  int ke = k < 0 ? errno : 0;
  long u = syscall(__NR_userfaultfd, O_CLOEXEC | UFFD_USER_MODE_ONLY);
  int ue = u < 0 ? errno : 0;
  long b = syscall(__NR_bpf, 0, NULL, 0);
  int be = b < 0 ? errno : 0;
  long p = syscall(__NR_perf_event_open, NULL, 0, -1, -1, 0);
  int pe = p < 0 ? errno : 0;
  long m = syscall(__NR_mount, "none", "/tmp", "tmpfs", 0, NULL);
  int me = m < 0 ? errno : 0;
  printf("{\"ptrace\":\"%s\",\"add_key\":\"%s\",\"userfaultfd\":\"%s\",\"bpf\":\"%s\",\"perf_event_open\":\"%s\",\"mount\":\"%s\"}\n",
         tr == 0 ? "ok" : (tr > 0 ? err(tr) : "killed"), ke ? err(ke) : "ok", ue ? err(ue) : "ok", be ? err(be) : "ok", pe ? err(pe) : "ok", me ? err(me) : "ok");
  return 0;
}

static int userns(void) {
  pid_t c = fork();
  if (c == 0) _exit(unshare(CLONE_NEWUSER) == 0 ? 0 : errno);
  int st = 0;
  waitpid(c, &st, 0);
  int e = WIFEXITED(st) ? WEXITSTATUS(st) : -1;
  printf("{\"userns\":\"%s\"}\n", e == 0 ? "ok" : (e > 0 ? err(e) : "killed"));
  return 0;
}

static int hugetlb(long mib, int touch, long ms) {
  size_t len = (size_t)mib << 20;
  char *p = mmap(NULL, len, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_HUGETLB, -1, 0);
  if (p == MAP_FAILED) { printf("{\"mapped\":\"%s\"}\n", err(errno)); return 0; }
  printf("{\"mapped\":\"ok\"}\n");
  fflush(stdout);
  if (touch) {
    for (size_t o = 0; o < len; o += (size_t)2 << 20) p[o] = 1;
    printf("{\"mapped\":\"ok\",\"touched\":\"ok\"}\n");
    fflush(stdout);
  }
  sleep_ms(ms);
  return 0;
}

static int pair(void) {
  const int fam[] = {AF_INET, AF_VSOCK, AF_TIPC};
  const char *name[] = {"AF_INET", "AF_VSOCK", "AF_TIPC"};
  printf("{");
  for (int i = 0; i < 3; i++) {
    int sv[2];
    int r = socketpair(fam[i], SOCK_STREAM, 0, sv);
    printf("%s\"%s\":\"%s\"", i ? "," : "", name[i], r == 0 ? "ok" : err(errno));
    if (r == 0) { close(sv[0]); close(sv[1]); }
  }
  printf("}\n");
  return 0;
}

static int mq(const char *name, int create) {
  if (!create) return mq_unlink(name) == 0 ? 0 : 1;
  struct mq_attr a;
  memset(&a, 0, sizeof a);
  a.mq_maxmsg = 1;
  a.mq_msgsize = 16;
  mqd_t q = mq_open(name, O_CREAT | O_EXCL | O_RDWR, 0644, &a);
  if (q == (mqd_t)-1) { printf("{\"mq\":\"%s\"}\n", err(errno)); return 1; }
  mq_close(q);
  printf("{\"mq\":\"ok\"}\n");
  return 0;
}

int main(int argc, char **argv) {
  if (argc < 2) return 2;
  const char *op = argv[1];
  // The set-uid root copy answers its euid and nothing else: no op that takes a path or a port runs as root.
  if (geteuid() != getuid()) {
    if (strcmp(op, "euid")) return 2;
    printf("{\"euid\":%d}\n", (int)geteuid());
    return 0;
  }
  if (!strcmp(op, "uring")) return uring();
  if (!strcmp(op, "vsock-connect") && argc == 3) return vsock_connect((unsigned)strtoul(argv[2], NULL, 10));
  if (!strcmp(op, "vsock-listen") && argc == 4) return vsock_listen((unsigned)strtoul(argv[2], NULL, 10), strtol(argv[3], NULL, 10));
  if (!strcmp(op, "fill") && argc == 4) return fill(argv[2], strtol(argv[3], NULL, 10));
  if (!strcmp(op, "pty") && argc == 4) return pty(atoi(argv[2]), strtol(argv[3], NULL, 10));
  if (!strcmp(op, "syscalls")) return syscalls();
  if (!strcmp(op, "userns")) return userns();
  if (!strcmp(op, "hugetlb") && argc == 5) return hugetlb(strtol(argv[2], NULL, 10), atoi(argv[3]), strtol(argv[4], NULL, 10));
  if (!strcmp(op, "socketpair")) return pair();
  if (!strcmp(op, "mq-create") && argc == 3) return mq(argv[2], 1);
  if (!strcmp(op, "mq-unlink") && argc == 3) return mq(argv[2], 0);
  if (!strcmp(op, "euid")) { printf("{\"euid\":%d}\n", (int)geteuid()); return 0; }
  if (!strcmp(op, "crash")) {
    struct rlimit l = {RLIM_INFINITY, RLIM_INFINITY};
    setrlimit(RLIMIT_CORE, &l);
    raise(SIGSEGV);
    return 3;
  }
  return 2;
}
