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
//   socketpair [family[:protocol] ...]  socketpair(2) for AF_INET, AF_VSOCK and AF_TIPC, or for each family (and
//                             protocol) given, stream then datagram: the address-family filter sees socket(2) only
//   mq-create <name>          the host's side: a POSIX message queue that stays until mq-unlink (run by the test, not caged)
//   mq-unlink <name>
//   locks <files> <per> <procs> <ms>  in each of procs processes, files memfds, each with per byte-range locks (every
//                             second byte, highest first, so none merge), then hold: kernel memory a run pins
//   ofdlocks <files> <k> <ms> files memfds, each mapped, given k open-file-description locks, and its descriptor closed
//                             (the mapping keeps the locks), then hold: locks the descriptor limit does not bound
//   filters <n> <procs> <ms> [len]  in each of procs processes, n AF_UNIX datagram sockets, each with a 4096-instruction
//                             classic socket filter of packet-length loads (or a len-instruction one of absolute loads,
//                             which compile larger),
//                             then hold: the host-wide budget for compiled filters
//   sockbuf <pairs> <procs> <ms>  in each of procs processes, pairs AF_UNIX stream socket pairs, the send buffer raised
//                             and both ends filled unread, then hold: data queued in socket buffers
//   seccomp <n>               the host's side: install an n-instruction seccomp filter (run by the test, not caged)
//   routes                    CSR-WO-3005a: each call and argument the launcher's filter denies, its neighbours that
//                             must stay allowed, the same with high bits set in a 32-bit argument, the x32 and i386
//                             entry points (each in a child), this process's Seccomp_filters and its environment's size
//   nnp <file> [arg ...]      set NoNewPrivs, then run file with the rest as its argument vector (the hermetic tests)
//   stack <n> <procs> <ms>    in each of procs processes, up to n seccomp filters of 4096 instructions on itself (by
//                             prctl), then hold: the host-wide budget for compiled filters, spent by a run's own filters
//   caged                     fix round R1: the calls the hermetic tests make under the launcher only, since without it
//                             they would ask the build host to load a module (the bridging and VLAN ioctls, a vsock
//                             socket and pair, and since R2 the encryption-key ioctl)
//   threads                   the x32 and i386 entry points, each called by the second thread of a two-thread child
//   acl <dirs> <n> <ms>       dirs directories under /tmp, each given an access and a default POSIX ACL of up to n
//                             (at most 4,000) named users and as many groups (the ids this process may name), then
//                             hold: kernel memory a run pins
//   memfdacl <files> <n> <ms> the same on memfds, each mapped, its descriptor closed
//   policy <n> <ms> <left>    n one-page ranges of a shared memfd, each given a memory policy, two kinds alternating, the
//                             mapping a window at a time and each window unmapped, then hold: policies kept in the inode.
//                             CSR-WO-3006: stops early (`stopped`) to print before it is killed, left ms from its start
//   leases <n> <procs> <ms>   in each of procs processes, one file of /tmp (tmpfs) opened to read n times, each open
//                             given a read lease, mapped, and closed, then hold: leases the descriptor limit does not bound
//   aio <ms>                  native-AIO contexts, as many events as the host gives, then hold: its shared budget
//   aio-one                   the host's side: one native-AIO context of one event (run by the test, not caged)
//   ioctl <cmd> ...           each ioctl command (hex) on an AF_UNIX datagram socket, a zeroed argument: its answer
//   binfmt <dir>              run a file of a format the kernel does not know, written in dir: its answer
//   inotify <n> <procs> <ms>  fix round R2: in each of procs processes, up to n inotify instances, then hold: a budget
//                             counted per user up the user-namespace chain, the host root user's included
//   sigpending <ms>           every ordinary signal it may hold, then real-time signals queued to itself (blocked), as
//                             many as it may, then hold: the same
//   ordinary <procs> <ms>     in each of procs processes, every ordinary signal it may hold, then hold: signals the
//                             kernel queues past the pending-signal limit and still counts up the chain
//   mqueue <ms>               POSIX message queues of the default size, as many as it may, then hold: the same
//   slabfrag <kind> <run_ms> <hold_ms> <end_ms> <size:N> ...  fix round R3: on one CPU, fill a cache to the run's
//                             charge budget, keep every Nth object, free the rest, next size, then hold: slab pages each
//                             held by one object (msg: SysV messages; dgram: AF_UNIX datagrams; files: tmpfs files, then
//                             mappings; all: dgram's, then files'); run_ms and end_ms count from the probe's start, and
//                             at end_ms it is stopped (CSR-WO-3006)
//   mmapin <procs> <run_ms> <hold_ms>  fix round R4: walk /usr, then map one page of each regular file in procs
//                             processes, each closed, and hold: host inodes pinned by mapping (procs 0: walk only)
//   preread <mb>              the host's side: read mb MiB of /usr/lib's larger files into the page cache (the test)
//   pin <mb> <procs> <ms>     the same files, spliced through a pipe into AF_UNIX sockets never read, then hold
//   inotify-one, sigqueue-one, mq-one <name>  the host's side of the three (run by the test as root, not caged)
//   counters                  each per-user counter the kernel keeps up the user-namespace chain, tried once: its answer
//   nsowner <path>            the host's side: the uid that owns the user namespace at path (run by the test as root)
//   splits <n> <procs> <ms>   in each of procs processes, one mapping split into n by unmapping every second page,
//                             then hold: the mapping tree's nodes, which the run is not charged for
//   unixq <listeners> <procs> <ms>  in each of procs processes, AF_UNIX listeners, each with its backlog of connections
//                             whose clients have closed, then hold
//   owners <n> <procs> <ms>   in each of procs processes, n opens of one file of /tmp, each mapped, given an owner
//                             (F_SETOWN) and closed, then hold until ms after the probe started: owner records the run
//                             is not charged for (fix round R5: one end for every process, and the opens stop 1.5 s
//                             before it, so each prints its line and every record is there at once)

#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/aio_abi.h>
#include <linux/filter.h>
#include <linux/io_uring.h>
#include <linux/seccomp.h>
#include <linux/tipc.h>
#include <linux/keyctl.h>
#include <linux/landlock.h>
#include <linux/userfaultfd.h>
#include <linux/vm_sockets.h>
#include <linux/sockios.h>
#include <linux/nsfs.h>
#include <linux/fscrypt.h>
#include <linux/sched.h>
#include <sys/inotify.h>
#include <sys/ipc.h>
#include <sys/shm.h>
#include <sys/msg.h>
#include <sys/sem.h>
#include <sys/uio.h>
#include <ftw.h>
#include <pthread.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <sys/xattr.h>
#include <mqueue.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <netinet/in.h>
#include <sys/file.h>
#include <sys/mman.h>
#include <poll.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <stddef.h>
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

// Raise the soft descriptor limit to the hard one, as any program may.
static void nofile_max(void) {
  struct rlimit l;
  if (getrlimit(RLIMIT_NOFILE, &l) == 0) { l.rlim_cur = l.rlim_max; setrlimit(RLIMIT_NOFILE, &l); }
}

// Run body(k) in procs processes (k = 0 .. procs-1), each printing one JSON line; the parent waits for all of them.
static int in_procs(int procs, void (*body)(int, long, long, long), long a, long b, long ms) {
  fflush(stdout);
  int forked = 0, first = 0;
  for (int k = 0; k < procs; k++) {
    pid_t c = fork();
    if (c == 0) { body(k, a, b, ms); fflush(stdout); _exit(0); }
    if (c < 0) { first = errno; break; }
    forked++;
  }
  while (wait(NULL) > 0) {}
  printf("{\"procs\":%d,\"fork\":\"%s\"}\n", forked, first ? err(first) : "ok");
  return 0;
}

static void locks_body(int k, long files, long per, long ms) {
  nofile_max();
  long held = 0;
  int first = 0;
  for (long f = 0; f < files && !first; f++) {
    int fd = memfd_create("clearseal-locks", 0);
    if (fd < 0) { first = errno; break; }
    for (long i = per - 1; i >= 0; i--) {
      struct flock l = {.l_type = F_WRLCK, .l_whence = SEEK_SET, .l_start = 2 * i, .l_len = 1};
      if (fcntl(fd, F_SETLK, &l) != 0) { first = errno; break; }
      held++;
    }
  }
  printf("{\"proc\":%d,\"locks\":%ld,\"error\":\"%s\"}\n", k, held, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

static int ofdlocks(long files, long k, long ms) {
  long held = 0, mapped = 0;
  int first = 0;
  for (long f = 0; f < files && !first; f++) {
    int fd = memfd_create("clearseal-ofd", 0);
    if (fd < 0) { first = errno; break; }
    if (ftruncate(fd, 4096) != 0 || mmap(NULL, 4096, PROT_NONE, MAP_SHARED, fd, 0) == MAP_FAILED) { first = errno; close(fd); break; }
    mapped++;
    for (long i = k - 1; i >= 0; i--) {
      struct flock l = {.l_type = F_WRLCK, .l_whence = SEEK_SET, .l_start = 2 * i, .l_len = 1, .l_pid = 0};
      if (fcntl(fd, F_OFD_SETLK, &l) != 0) { first = errno; break; }
      held++;
    }
    close(fd);
  }
  printf("{\"files\":%ld,\"locks\":%ld,\"error\":\"%s\"}\n", mapped, held, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
  return 0;
}

static void sockbuf_body(int k, long pairs, long unused, long ms) {
  (void)unused;
  nofile_max();
  static char chunk[65536];
  long queued = 0, made = 0;
  int first = 0;
  for (long p = 0; p < pairs && !first; p++) {
    int sv[2];
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK, 0, sv) != 0) { first = errno; break; }
    made++;
    for (int e = 0; e < 2; e++) {
      int big = 1 << 30;
      setsockopt(sv[e], SOL_SOCKET, SO_SNDBUF, &big, sizeof big);
      for (;;) {
        ssize_t w = write(sv[e], chunk, sizeof chunk);
        if (w <= 0) { if (w < 0 && errno != EAGAIN) first = errno; break; }
        queued += w;
      }
    }
  }
  printf("{\"proc\":%d,\"pairs\":%ld,\"queued\":%ld,\"error\":\"%s\"}\n", k, made, queued, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

static int filter_abs = 0; // 0: packet-length loads, 4096 of them; else that many absolute loads

static void filters_body(int k, long n, long unused, long ms) {
  (void)unused;
  nofile_max();
  static struct sock_filter code[4096];
  for (int i = 0; i < 4095; i++) code[i] = filter_abs ? (struct sock_filter)BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0) : (struct sock_filter)BPF_STMT(BPF_LD | BPF_W | BPF_LEN, 0);
  // Absolute loads compile larger: the longest such filter the socket's option memory (optmem_max) takes is shorter.
  int len = filter_abs > 0 ? filter_abs : 4096;
  code[len - 1] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, 0xffff);
  struct sock_fprog prog = {.len = (unsigned short)len, .filter = code};
  long attached = 0;
  int first = 0;
  for (long i = 0; i < n; i++) {
    int s = socket(AF_UNIX, SOCK_DGRAM, 0);
    if (s < 0) { first = errno; break; }
    if (setsockopt(s, SOL_SOCKET, SO_ATTACH_FILTER, &prog, sizeof prog) != 0) { first = errno; close(s); break; }
    attached++;
  }
  printf("{\"proc\":%d,\"filters\":%ld,\"error\":\"%s\"}\n", k, attached, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

static int seccomp_n(int n) {
  struct sock_filter *code = calloc((size_t)n, sizeof *code);
  if (!code) return 1;
  for (int i = 0; i < n - 1; i++) code[i] = (struct sock_filter)BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0);
  code[n - 1] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW);
  struct sock_fprog prog = {.len = (unsigned short)n, .filter = code};
  int r = prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) == 0 ? (int)syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &prog) : -1;
  printf("{\"seccomp\":\"%s\"}\n", r == 0 ? "ok" : err(errno));
  return 0;
}

// CSR-WO-3005a: "ok" or the errno's name, for a call that returned r.
static const char *res(long r) { return r >= 0 ? "ok" : err(errno); }

// A system call by its i386 entry point (int 0x80), getpid there: 20.
static long i386_getpid(void) {
  long r;
  __asm__ volatile("int $0x80" : "=a"(r) : "a"(20L) : "memory", "r8", "r9", "r10", "r11");
  return r;
}

// The second thread's call, for entry's two-thread form.
static void *entry_thread(void *how) {
  if (how) syscall(__X32_SYSCALL_BIT | __NR_getpid);
  else i386_getpid();
  return NULL;
}

// A call by the x32 (how 1) or i386 (how 0) entry point, in a child that leaves no core dump: how the child ended.
// With thread set, the call is made by a second thread while the first waits: a filter that killed only the calling
// thread would leave the process to exit by itself ("ran").
static const char *entry(int how, int thread) {
  static char b[6][48];
  char *out = b[how + 3 * thread];
  pid_t c = fork();
  if (c == 0) {
    prctl(PR_SET_DUMPABLE, 0, 0, 0, 0);
    // how 2: the lowest x32 number, read(2)'s, of no descriptor (fix round R2: the filter's boundary itself).
    if (!thread) _exit((how == 2 ? syscall(__X32_SYSCALL_BIT, -1L, 0L, 0L) : how ? syscall(__X32_SYSCALL_BIT | __NR_getpid) : i386_getpid()) < 0 ? 2 : 0);
    pthread_t t;
    if (pthread_create(&t, NULL, entry_thread, how ? (void *)1 : NULL) != 0) _exit(3);
    sleep_ms(300);
    _exit(0);
  }
  int st = 0;
  if (c < 0 || waitpid(c, &st, 0) != c) return "no child";
  if (WIFSIGNALED(st)) snprintf(out, 48, "signal %s", sigabbrev_np(WTERMSIG(st)) ? sigabbrev_np(WTERMSIG(st)) : "?");
  else snprintf(out, 48, "%s", WEXITSTATUS(st) == 0 ? "ran" : "failed");
  return out;
}

// A seccomp filter that allows everything, installed by how (0: seccomp(2), 1: prctl, 2: prctl with high bits set in its
// option) in a child that sets NoNewPrivs itself, so this process's own count of filters does not change.
static const char *own_filter(int how) {
  static char b[3][32];
  pid_t c = fork();
  if (c == 0) {
    struct sock_filter allow[] = {BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)};
    struct sock_fprog p = {.len = 1, .filter = allow};
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) _exit(255);
    long r = how == 0 ? syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &p) : how == 1 ? prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &p, 0, 0) : syscall(SYS_prctl, (long)PR_SET_SECCOMP | (1L << 32), (long)SECCOMP_MODE_FILTER, &p, 0L, 0L);
    _exit(r == 0 ? 0 : errno);
  }
  int st = 0;
  if (c < 0 || waitpid(c, &st, 0) != c || !WIFEXITED(st) || WEXITSTATUS(st) == 255) return "no child";
  snprintf(b[how], sizeof b[how], "%s", WEXITSTATUS(st) == 0 ? "ok" : err(WEXITSTATUS(st)));
  return b[how];
}

static void stack_body(int k, long n, long unused, long ms) {
  (void)unused;
  static struct sock_filter code[4096];
  for (int i = 0; i < 4095; i++) code[i] = (struct sock_filter)BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0);
  code[4095] = (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW);
  struct sock_fprog prog = {.len = 4096, .filter = code};
  long installed = 0;
  int first = 0;
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) first = errno;
  for (long i = 0; i < n && !first; i++) {
    if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &prog, 0, 0) != 0) { first = errno; break; }
    installed++;
  }
  printf("{\"proc\":%d,\"filters\":%ld,\"error\":\"%s\"}\n", k, installed, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

// The calls the hermetic tests make only under the launcher: the ioctls, by their low word and with high bits set, on
// an AF_UNIX datagram socket; a vsock socket and pair.
static int caged(void) {
  static const unsigned cmds[] = {SIOCGIFBR, SIOCSIFBR, SIOCBRADDBR, SIOCBRDELBR, SIOCBRADDIF, SIOCBRDELIF, SIOCGIFVLAN, SIOCSIFVLAN};
  static const char *names[] = {"gifbr", "sifbr", "braddbr", "brdelbr", "braddif", "brdelif", "gifvlan", "sifvlan"};
  char arg[256];
  int s = socket(AF_UNIX, SOCK_DGRAM, 0);
  printf("{");
  for (unsigned i = 0; i < sizeof cmds / sizeof cmds[0]; i++) {
    memset(arg, 0, sizeof arg);
    printf("%s\"ioctl_%s\":\"%s\"", i ? "," : "", names[i], res(syscall(SYS_ioctl, s, (long)cmds[i], arg)));
  }
  memset(arg, 0, sizeof arg);
  printf(",\"ioctl_gifvlan_high\":\"%s\"", res(syscall(SYS_ioctl, s, (long)SIOCGIFVLAN | (1L << 32), arg)));
  close(s);
  // Fix round R2: adding a file-system encryption key, on the root directory (the file system's own code may ask
  // for a crypto module, so this runs where the others do).
  int root = open("/", O_RDONLY | O_DIRECTORY);
  struct fscrypt_add_key_arg key;
  memset(&key, 0, sizeof key);
  printf(",\"ioctl_add_key\":\"%s\"", res(syscall(SYS_ioctl, root, (long)FS_IOC_ADD_ENCRYPTION_KEY, &key)));
  if (root >= 0) close(root);
  long v = socket(AF_VSOCK, SOCK_STREAM, 0);
  printf(",\"socket_vsock\":\"%s\"", res(v));
  if (v >= 0) close((int)v);
  int sv[2];
  long p = socketpair(AF_VSOCK, SOCK_STREAM, 0, sv);
  printf(",\"pair_vsock\":\"%s\"", res(p));
  if (p == 0) { close(sv[0]); close(sv[1]); }
  printf("}\n");
  return 0;
}

// set_mempolicy_home_node and setxattrat, by number: no libc wrapper for either.
#ifndef MPOL_BIND
#define MPOL_DEFAULT 0
#define MPOL_PREFERRED 1
#define MPOL_BIND 2
#endif
struct clearseal_xattr_args { unsigned long long value; unsigned size, flags; };

// A POSIX ACL in its xattr form: the owner, up to n named users and n named groups (from ids, which this process may
// name), the owning group, the mask and other. Returns its length in bytes.
static size_t acl_value(unsigned char *buf, const unsigned *ids, int n) {
  size_t o = 0;
  unsigned v = 2;
  memcpy(buf, &v, 4);
  o = 4;
  #define ENT(tag, perm, id) do { unsigned short t_ = (tag), p_ = (perm); unsigned i_ = (id); memcpy(buf + o, &t_, 2); memcpy(buf + o + 2, &p_, 2); memcpy(buf + o + 4, &i_, 4); o += 8; } while (0)
  ENT(0x01, 7, 0xffffffffu);
  for (int i = 0; i < n; i++) ENT(0x02, 5, ids[i]);
  ENT(0x04, 5, 0xffffffffu);
  for (int i = 0; i < n; i++) ENT(0x08, 5, ids[i]);
  ENT(0x10, 7, 0xffffffffu);
  ENT(0x20, 0, 0xffffffffu);
  #undef ENT
  return o;
}

// The ids this process may name in an ACL, ascending, up to max: under a user namespace only the mapped ones.
static int acl_ids(const char *path, unsigned *ids, int max) {
  static unsigned char one[64];
  int n = 0;
  for (unsigned id = 0; id < 65536 && n < max; id++) {
    size_t len = acl_value(one, &id, 1);
    if (setxattr(path, "system.posix_acl_access", one, len, 0) == 0) ids[n++] = id;
    else if (errno != EINVAL) break;
  }
  return n;
}

static void acls(int memfds, long count, long n, long ms) {
  static unsigned ids[4000];
  static unsigned char value[4 + 8 * (2 * 4000 + 4)];
  char base[] = "/tmp/clearseal-acl-XXXXXX";
  int first = 0, k = 0;
  long made = 0, set = 0;
  if (n < 1 || n > 4000) n = 4000; // an ACL's xattr form is at most 64 KiB: 4,000 named users and groups each fit
  if (!mkdtemp(base)) first = errno;
  char path[128];
  if (!first) {
    snprintf(path, sizeof path, "%s/ids", base);
    if (mkdir(path, 0700) != 0) first = errno;
    else k = acl_ids(path, ids, (int)n);
    if (!first && k == 0) first = errno ? errno : EINVAL;
  }
  size_t len = k ? acl_value(value, ids, k) : 0;
  for (long i = 0; i < count && !first; i++) {
    if (memfds) {
      int fd = memfd_create("clearseal-acl", 0);
      if (fd < 0) { first = errno; break; }
      if (mmap(NULL, 4096, PROT_NONE, MAP_SHARED, fd, 0) == MAP_FAILED) { first = errno; close(fd); break; }
      made++;
      if (fsetxattr(fd, "system.posix_acl_access", value, len, 0) != 0) first = errno;
      else set++;
      close(fd);
    } else {
      snprintf(path, sizeof path, "%s/%ld", base, i);
      if (mkdir(path, 0700) != 0) { first = errno; break; }
      made++;
      if (setxattr(path, "system.posix_acl_access", value, len, 0) != 0) { first = errno; break; }
      set++;
      if (setxattr(path, "system.posix_acl_default", value, len, 0) != 0) { first = errno; break; }
      set++;
    }
  }
  printf("{\"made\":%ld,\"acls\":%ld,\"ids\":%d,\"bytes\":%zu,\"error\":\"%s\"}\n", made, set, k, len, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

static long sf_now_ms(void);
/** How long before the program kills the probe a fill stops, to print its line (CSR-WO-3006: measured on CI, a
 *  policy run killed mid-fill printed nothing, though the host's slab had risen 323 MB). */
#define PRINT_ROOM_MS 300

static int policy(long n, long ms, long left) {
  const long page = 4096, window = 1024;
  unsigned long node0 = 1;
  long set = 0;
  int first = 0;
  const long start = sf_now_ms();
  const char *stopped = "none";
  int fd = memfd_create("clearseal-policy", 0);
  if (fd < 0 || ftruncate(fd, n * page) != 0) first = errno;
  for (long w = 0; w < n && !first; w += window) {
    if (sf_now_ms() - start >= left - PRINT_ROOM_MS) { stopped = "deadline"; break; }
    long len = n - w < window ? n - w : window;
    char *a = mmap(NULL, (size_t)(len * page), PROT_NONE, MAP_SHARED, fd, w * page);
    if (a == MAP_FAILED) { first = errno; break; }
    for (long i = 0; i < len; i++) {
      int mode = (w + i) % 2 ? MPOL_PREFERRED : MPOL_BIND;
      if (syscall(SYS_mbind, a + i * page, page, mode, &node0, 64UL, 0U) != 0) { first = errno; break; }
      set++;
    }
    munmap(a, (size_t)(len * page));
  }
  printf("{\"policies\":%ld,\"error\":\"%s\",\"stopped\":\"%s\",\"at_ms\":%ld}\n", set, first ? err(first) : "none", stopped, sf_now_ms() - start);
  fflush(stdout);
  sleep_ms(ms);
  return 0;
}

// The delegation command and its argument (the kernel's uapi fcntl.h; not in the C library's header).
#define CLEARSEAL_F_GETDELEG 1039
#define CLEARSEAL_F_SETDELEG 1040
struct clearseal_delegation { uint32_t d_flags; uint16_t d_type; uint16_t pad; };

/** One read lease (deleg 0) or read delegation (deleg 1) on the open fd. */
static int lease(int fd, long deleg) {
  struct clearseal_delegation d = { 0, F_RDLCK, 0 };
  return deleg ? fcntl(fd, CLEARSEAL_F_SETDELEG, &d) : fcntl(fd, F_SETLEASE, F_RDLCK);
}

static void leases_body(int k, long n, long deleg, long ms) {
  long held = 0;
  int first = 0;
  // A file for each 1,000 leases (a new lease scans the file's others, so one file for all would take quadratic
  // time). Each file's name goes before any lease is taken (unlinking a delegated file waits for the delegation's
  // break): a descriptor open to read keeps it while its leases are taken, each on a fresh open through /proc, and
  // after that the mappings keep it.
  for (long f = 0; held < n && !first; f++) {
    char path[64], again[64];
    snprintf(path, sizeof path, "/tmp/clearseal-lease-%d-%d-%ld", (int)getpid(), k, f);
    int w = open(path, O_CREAT | O_EXCL | O_RDWR, 0600);
    if (w < 0 || ftruncate(w, 4096) != 0) { first = errno; if (w >= 0) { close(w); unlink(path); } break; }
    int keep = open(path, O_RDONLY);
    if (keep < 0) first = errno;
    close(w);
    unlink(path);
    snprintf(again, sizeof again, "/proc/self/fd/%d", keep);
    for (long i = 0; i < 1000 && held < n && !first; i++) {
      int fd = open(again, O_RDONLY);
      if (fd < 0) { first = errno; break; }
      if (lease(fd, deleg) != 0) { first = errno; close(fd); break; }
      if (mmap(NULL, 4096, PROT_READ, MAP_SHARED, fd, 0) == MAP_FAILED) { first = errno; close(fd); break; }
      held++;
      close(fd);
    }
    if (keep >= 0) close(keep);
  }
  printf("{\"proc\":%d,\"leases\":%ld,\"error\":\"%s\"}\n", k, held, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

/** n one-page anonymous mappings in one region, each named its own name (PR_SET_VMA), so no two merge: each name is
 *  kept in kernel memory for its mapping's life. Stops at the first refusal (the run's map count, or its memory). */
static void vmanames_body(int k, long n, long unused, long ms) {
  (void)unused;
  long named = 0;
  int first = 0;
  char *region = n > 0 ? mmap(NULL, (size_t)n * 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0) : NULL;
  if (region == MAP_FAILED) first = errno;
  for (long i = 0; i < n && !first; i++) {
    char name[80];
    snprintf(name, sizeof name, "clearseal-%d-%ld-%050ld", k, i, i);
    if (prctl(PR_SET_VMA, PR_SET_VMA_ANON_NAME, (unsigned long)(region + i * 4096), 4096, (unsigned long)name) != 0) first = errno;
    else named++;
  }
  printf("{\"proc\":%d,\"names\":%ld,\"error\":\"%s\"}\n", k, named, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

static int aio(long ms) {
  long events = 0, n = 65536;
  int first = 0;
  while (n >= 1) {
    aio_context_t ctx = 0;
    if (syscall(SYS_io_setup, n, &ctx) == 0) events += n;
    else if (errno == EAGAIN) n /= 2;
    else { first = errno; break; }
  }
  printf("{\"events\":%ld,\"error\":\"%s\"}\n", events, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
  return 0;
}

static int aio_one(void) {
  aio_context_t ctx = 0;
  long r = syscall(SYS_io_setup, 1, &ctx);
  printf("{\"aio\":\"%s\"}\n", res(r));
  if (r == 0) syscall(SYS_io_destroy, ctx);
  return 0;
}

static int ioctls(int argc, char **argv) {
  char arg[256];
  int s = socket(AF_UNIX, SOCK_DGRAM, 0);
  printf("{");
  for (int i = 2; i < argc; i++) {
    memset(arg, 0, sizeof arg);
    printf("%s\"%s\":\"%s\"", i > 2 ? "," : "", argv[i], res(syscall(SYS_ioctl, s, strtol(argv[i], NULL, 16), arg)));
  }
  printf("}\n");
  return 0;
}

static int binfmt(const char *dir) {
  char path[256];
  snprintf(path, sizeof path, "%s/clearseal-binfmt", dir);
  int fd = open(path, O_CREAT | O_TRUNC | O_WRONLY, 0700);
  static const unsigned char magic[16] = {0x01, 0x02, 0xc3, 0xd4, 0x05, 0x06, 0x07, 0x08};
  if (fd < 0 || write(fd, magic, sizeof magic) != (ssize_t)sizeof magic) { printf("{\"binfmt\":\"write %s\"}\n", err(errno)); return 0; }
  close(fd);
  char *argv[] = {path, NULL}, *envp[] = {NULL};
  execve(path, argv, envp);
  printf("{\"binfmt\":\"%s\"}\n", err(errno));
  unlink(path);
  return 0;
}

// Whether `routes` makes its socket and pair calls of families other than AF_UNIX. `routes-local` leaves them out:
// without the launcher such a call can ask the host's kernel for a module, so only CI's runners make them.
static int families = 1;

static int routes(char **envp) {
  const long HIGH = 1L << 32;
  int fd = memfd_create("clearseal-routes", 0);
  if (fd < 0 || ftruncate(fd, 4096) != 0) { printf("{\"memfd\":\"%s\"}\n", err(errno)); return 0; }
  struct flock l = {.l_type = F_WRLCK, .l_whence = SEEK_SET, .l_start = 0, .l_len = 1};
  struct flock o = {.l_type = F_WRLCK, .l_whence = SEEK_SET, .l_start = 2, .l_len = 1, .l_pid = 0};
  struct flock q = {.l_type = F_WRLCK, .l_whence = SEEK_SET, .l_start = 4, .l_len = 1};
  struct flock g = {.l_type = F_WRLCK, .l_whence = SEEK_SET, .l_start = 0, .l_len = 0};
  struct flock og = {.l_type = F_WRLCK, .l_whence = SEEK_SET, .l_start = 0, .l_len = 0, .l_pid = 0};
  printf("{\"setlk\":\"%s\"", res(fcntl(fd, F_SETLK, &l)));
  printf(",\"setlkw\":\"%s\"", res(fcntl(fd, F_SETLKW, &l)));
  printf(",\"ofd_setlk\":\"%s\"", res(fcntl(fd, F_OFD_SETLK, &o)));
  o.l_start = 6;
  printf(",\"ofd_setlkw\":\"%s\"", res(fcntl(fd, F_OFD_SETLKW, &o)));
  printf(",\"setlk_high\":\"%s\"", res(syscall(SYS_fcntl, fd, (long)F_SETLK | HIGH, &q)));
  printf(",\"flock\":\"%s\"", res(flock(fd, LOCK_EX | LOCK_NB)));
  printf(",\"getfl\":\"%s\"", res(fcntl(fd, F_GETFL)));
  printf(",\"setfd\":\"%s\"", res(fcntl(fd, F_SETFD, FD_CLOEXEC)));
  printf(",\"getlk\":\"%s\"", res(fcntl(fd, F_GETLK, &g)));
  printf(",\"ofd_getlk\":\"%s\"", res(fcntl(fd, F_OFD_GETLK, &og)));
  // Fix round R1: a lease (a read lease, on a file of /tmp opened to read: the kind tmpfs gives), extended attributes
  // and memory policies, each by number, with their neighbours. Each set is undone, so the next starts clean.
  char dir[] = "/tmp/clearseal-routes-XXXXXX", file[64];
  int made = mkdtemp(dir) != NULL;
  snprintf(file, sizeof file, "%s/f", dir);
  int ff = made ? open(file, O_CREAT | O_RDWR, 0600) : -1;
  if (ff >= 0) close(ff);
  int rd = made ? open(file, O_RDONLY) : -1;
  printf(",\"setlease\":\"%s\"", res(fcntl(rd, F_SETLEASE, F_RDLCK)));
  fcntl(rd, F_SETLEASE, F_UNLCK);
  printf(",\"setlease_high\":\"%s\"", res(syscall(SYS_fcntl, rd, (long)F_SETLEASE | HIGH, (long)F_RDLCK)));
  fcntl(rd, F_SETLEASE, F_UNLCK);
  printf(",\"getlease\":\"%s\"", res(fcntl(rd, F_GETLEASE)));
  struct clearseal_delegation gd = { 0, 0, 0 }, ud = { 0, F_UNLCK, 0 };
  printf(",\"setdeleg\":\"%s\"", res(lease(rd, 1)));
  fcntl(rd, CLEARSEAL_F_SETDELEG, &ud);
  printf(",\"setdeleg_high\":\"%s\"", res(syscall(SYS_fcntl, rd, (long)CLEARSEAL_F_SETDELEG | HIGH, (long)(uintptr_t)&gd)));
  fcntl(rd, CLEARSEAL_F_SETDELEG, &ud);
  printf(",\"getdeleg\":\"%s\"", res(fcntl(rd, CLEARSEAL_F_GETDELEG, &gd)));
  printf(",\"fsetxattr\":\"%s\"", res(fsetxattr(rd, "user.clearseal", "1", 1, 0)));
  fremovexattr(rd, "user.clearseal");
  printf(",\"setxattr\":\"%s\"", res(setxattr(file, "user.clearseal", "1", 1, 0)));
  removexattr(file, "user.clearseal");
  printf(",\"lsetxattr\":\"%s\"", res(lsetxattr(file, "user.clearseal", "1", 1, 0)));
  removexattr(file, "user.clearseal");
  struct clearseal_xattr_args xa = {.value = (unsigned long long)(uintptr_t)"1", .size = 1, .flags = 0};
  printf(",\"setxattrat\":\"%s\"", res(syscall(463, AT_FDCWD, file, 0, "user.clearseal", &xa, sizeof xa)));
  removexattr(file, "user.clearseal");
  char got[256];
  printf(",\"getxattr\":\"%s\"", res(getxattr(file, "user.clearseal", got, sizeof got)));
  // Fix round R2: a directory notice on the routes' directory, then cleared.
  int dd = made ? open(dir, O_RDONLY | O_DIRECTORY) : -1;
  printf(",\"notify\":\"%s\"", res(fcntl(dd, F_NOTIFY, DN_MODIFY)));
  fcntl(dd, F_NOTIFY, 0);
  if (dd >= 0) close(dd);
  printf(",\"listxattr\":\"%s\"", res(listxattr(file, got, sizeof got)));
  if (rd >= 0) close(rd);
  if (made) { unlink(file); rmdir(dir); }
  char *m = mmap(NULL, 4096, PROT_READ, MAP_SHARED, fd, 0);
  unsigned long node0 = 1;
  printf(",\"mbind\":\"%s\"", res(m == MAP_FAILED ? -1 : syscall(SYS_mbind, m, 4096UL, MPOL_DEFAULT, NULL, 0UL, 0U)));
  printf(",\"set_mempolicy\":\"%s\"", res(syscall(SYS_set_mempolicy, MPOL_DEFAULT, NULL, 0UL)));
  printf(",\"set_mempolicy_home_node\":\"%s\"", res(m == MAP_FAILED ? -1 : syscall(450, m, 4096UL, 0UL, 0UL)));
  printf(",\"madvise\":\"%s\"", res(m == MAP_FAILED ? -1 : madvise(m, 4096, MADV_NORMAL)));
  int mode = -1;
  printf(",\"get_mempolicy\":\"%s\"", res(syscall(SYS_get_mempolicy, &mode, &node0, 64UL, NULL, 0UL)));
  if (m != MAP_FAILED) munmap(m, 4096);
  aio_context_t ctx = 0;
  long a = syscall(SYS_io_setup, 1, &ctx);
  printf(",\"io_setup\":\"%s\"", res(a));
  if (a == 0) syscall(SYS_io_destroy, ctx);
  close(fd);
  // A valid two-instruction classic filter (accept every packet) on an AF_UNIX datagram socket.
  struct sock_filter code[] = {BPF_STMT(BPF_LD | BPF_W | BPF_LEN, 0), BPF_STMT(BPF_RET | BPF_K, 0xffff)};
  struct sock_fprog prog = {.len = 2, .filter = code};
  int s = socket(AF_UNIX, SOCK_DGRAM, 0);
  printf(",\"socket_unix\":\"%s\"", res(s));
  printf(",\"attach_filter\":\"%s\"", res(setsockopt(s, SOL_SOCKET, SO_ATTACH_FILTER, &prog, sizeof prog)));
  setsockopt(s, SOL_SOCKET, SO_DETACH_FILTER, NULL, 0);
  printf(",\"attach_filter_high_level\":\"%s\"", res(syscall(SYS_setsockopt, s, (long)SOL_SOCKET | HIGH, (long)SO_ATTACH_FILTER, &prog, (long)sizeof prog)));
  setsockopt(s, SOL_SOCKET, SO_DETACH_FILTER, NULL, 0);
  printf(",\"attach_filter_high_name\":\"%s\"", res(syscall(SYS_setsockopt, s, (long)SOL_SOCKET, (long)SO_ATTACH_FILTER | HIGH, &prog, (long)sizeof prog)));
  setsockopt(s, SOL_SOCKET, SO_DETACH_FILTER, NULL, 0);
  // A reuseport group's filter needs an unbound socket with SO_REUSEPORT: an inet one where the host gives it, else
  // the AF_UNIX one, where the kernel compiles the filter and then refuses it (EINVAL), past any system-call filter.
  int r = families ? socket(AF_INET, SOCK_DGRAM, 0) : -1, one = 1;
  if (r >= 0) setsockopt(r, SOL_SOCKET, SO_REUSEPORT, &one, sizeof one);
  printf(",\"reuseport_on\":\"%s\"", r >= 0 ? "inet" : "unix");
  printf(",\"reuseport_cbpf\":\"%s\"", res(setsockopt(r >= 0 ? r : s, SOL_SOCKET, SO_ATTACH_REUSEPORT_CBPF, &prog, sizeof prog)));
  if (r >= 0) close(r);
  // The eBPF forms take a program's descriptor, which only bpf(2) makes: -1 reaches the kernel's lookup (EBADF).
  int bad = -1;
  printf(",\"attach_bpf\":\"%s\"", res(setsockopt(s, SOL_SOCKET, SO_ATTACH_BPF, &bad, sizeof bad)));
  printf(",\"reuseport_ebpf\":\"%s\"", res(setsockopt(s, SOL_SOCKET, SO_ATTACH_REUSEPORT_EBPF, &bad, sizeof bad)));
  int big = 1 << 16;
  printf(",\"sndbuf\":\"%s\"", res(setsockopt(s, SOL_SOCKET, SO_SNDBUF, &big, sizeof big)));
  // The filter option's number at another level: not SOL_SOCKET's option, so not the filter's to deny.
  printf(",\"attach_other_level\":\"%s\"", res(setsockopt(s, SOL_IP, SO_ATTACH_FILTER, &prog, sizeof prog)));
  int queued = 0;
  printf(",\"fionread\":\"%s\"", res(ioctl(s, FIONREAD, &queued)));
  // Fix round R2: the owner and signal commands, and their ioctl siblings, on the AF_UNIX socket; each set is undone.
  int me = getpid(), on = 1, off = 0;
  struct f_owner_ex ox = {.type = F_OWNER_PID, .pid = me};
  printf(",\"setown\":\"%s\"", res(fcntl(s, F_SETOWN, me)));
  printf(",\"setown_high\":\"%s\"", res(syscall(SYS_fcntl, s, (long)F_SETOWN | HIGH, (long)me)));
  printf(",\"setown_ex\":\"%s\"", res(fcntl(s, F_SETOWN_EX, &ox)));
  printf(",\"setsig\":\"%s\"", res(fcntl(s, F_SETSIG, SIGIO)));
  printf(",\"getown\":\"%s\"", res(fcntl(s, F_GETOWN)));
  printf(",\"getsig\":\"%s\"", res(fcntl(s, F_GETSIG)));
  printf(",\"fiosetown\":\"%s\"", res(ioctl(s, FIOSETOWN, &me)));
  printf(",\"siocspgrp\":\"%s\"", res(ioctl(s, SIOCSPGRP, &me)));
  printf(",\"fioasync\":\"%s\"", res(ioctl(s, FIOASYNC, &on)));
  ioctl(s, FIOASYNC, &off);
  printf(",\"fioasync_high\":\"%s\"", res(syscall(SYS_ioctl, s, (long)FIOASYNC | HIGH, (long)(uintptr_t)&on)));
  ioctl(s, FIOASYNC, &off);
  int fg = 0;
  printf(",\"fiogetown\":\"%s\"", res(ioctl(s, FIOGETOWN, &fg)));
  // inotify's constructors, and listen on an unbound AF_UNIX stream socket (the kernel's own refusal is EINVAL).
  long in = syscall(SYS_inotify_init);
  printf(",\"inotify_init\":\"%s\"", res(in));
  // The three calls that queue a signal with a code the caller names, to itself, signal 0: checked, nothing delivered.
  siginfo_t qi;
  memset(&qi, 0, sizeof qi);
  qi.si_code = SI_QUEUE;
  printf(",\"rt_sigqueueinfo\":\"%s\"", res(syscall(SYS_rt_sigqueueinfo, getpid(), 0, &qi)));
  printf(",\"rt_tgsigqueueinfo\":\"%s\"", res(syscall(SYS_rt_tgsigqueueinfo, getpid(), gettid(), 0, &qi)));
  long self = syscall(SYS_pidfd_open, getpid(), 0);
  printf(",\"pidfd_send_signal\":\"%s\"", res(syscall(SYS_pidfd_send_signal, (int)self, 0, &qi, 0)));
  if (self >= 0) close((int)self);
  // Fix round R3: the System V constructors, each object removed at once if made; msgsnd to no queue; and the four
  // page-moving calls on no descriptor (past the filter, EBADF).
  long mq_id = syscall(SYS_msgget, (long)IPC_PRIVATE, (long)(IPC_CREAT | 0600));
  printf(",\"msgget\":\"%s\"", res(mq_id));
  if (mq_id >= 0) msgctl((int)mq_id, IPC_RMID, NULL);
  long sm = syscall(SYS_semget, (long)IPC_PRIVATE, 1L, (long)(IPC_CREAT | 0600));
  printf(",\"semget\":\"%s\"", res(sm));
  if (sm >= 0) semctl((int)sm, 0, IPC_RMID);
  long sh = syscall(SYS_shmget, (long)IPC_PRIVATE, 4096L, (long)(IPC_CREAT | 0600));
  printf(",\"shmget\":\"%s\"", res(sh));
  if (sh >= 0) shmctl((int)sh, IPC_RMID, NULL);
  struct { long t; char c; } r3msg = {1, 0};
  printf(",\"msgsnd\":\"%s\"", res(syscall(SYS_msgsnd, -1L, &r3msg, 1L, (long)IPC_NOWAIT)));
  struct iovec iv = {.iov_base = &r3msg, .iov_len = 1};
  printf(",\"splice\":\"%s\"", res(syscall(SYS_splice, -1L, 0L, -1L, 0L, 1L, 0L)));
  printf(",\"tee\":\"%s\"", res(syscall(SYS_tee, -1L, -1L, 1L, 0L)));
  printf(",\"vmsplice\":\"%s\"", res(syscall(SYS_vmsplice, -1L, &iv, 1L, 0L)));
  printf(",\"sendfile\":\"%s\"", res(syscall(SYS_sendfile, -1L, -1L, 0L, 1L)));
  // Fix round R4: Landlock's three calls. Asking the ABI version makes nothing; a rule or a restriction on no
  // descriptor reaches EBADF past the filter. restrict_self asks for NoNewPrivs before it reads the descriptor, so it
  // runs in a child that sets it, and the child's exit status carries the answer.
  printf(",\"landlock_create_ruleset\":\"%s\"", res(syscall(SYS_landlock_create_ruleset, 0L, 0L, 1L)));
  printf(",\"landlock_add_rule\":\"%s\"", res(syscall(SYS_landlock_add_rule, -1L, 1L, 0L, 0L)));
  fflush(stdout);
  pid_t lr = fork();
  if (lr == 0) {
    prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
    long r = syscall(SYS_landlock_restrict_self, -1L, 0L);
    _exit(r == 0 ? 0 : errno > 0 && errno < 255 ? errno : 255);
  }
  int lw = 0;
  if (lr > 0) waitpid(lr, &lw, 0);
  errno = lr > 0 && WIFEXITED(lw) ? WEXITSTATUS(lw) : EIO;
  printf(",\"landlock_restrict_self\":\"%s\"", res(errno == 0 ? 0 : -1));
  if (in >= 0) close((int)in);
  in = inotify_init1(IN_CLOEXEC);
  printf(",\"inotify_init1\":\"%s\"", res(in));
  if (in >= 0) close((int)in);
  int ls = socket(AF_UNIX, SOCK_STREAM, 0);
  printf(",\"listen\":\"%s\"", res(listen(ls, 1)));
  if (ls >= 0) close(ls);
  if (s >= 0) close(s);
  int sv[2];
  long p = socketpair(AF_UNIX, SOCK_STREAM, 0, sv);
  printf(",\"pair_unix\":\"%s\"", res(p));
  if (p == 0) { close(sv[0]); close(sv[1]); }
  if (families) {
  p = socketpair(AF_INET, SOCK_STREAM, 0, sv);
  printf(",\"pair_inet\":\"%s\"", res(p));
  if (p == 0) { close(sv[0]); close(sv[1]); }
  p = syscall(SYS_socketpair, (long)AF_INET | HIGH, (long)SOCK_STREAM, 0L, sv);
  printf(",\"pair_inet_high\":\"%s\"", res(p));
  if (p == 0) { close(sv[0]); close(sv[1]); }
  long n = socket(AF_INET, SOCK_DGRAM, 0);
  printf(",\"socket_inet\":\"%s\"", res(n));
  if (n >= 0) close((int)n);
  n = syscall(SYS_socket, (long)AF_INET | HIGH, (long)SOCK_DGRAM, 0L);
  printf(",\"socket_inet_high\":\"%s\"", res(n));
  if (n >= 0) close((int)n);
  // A route socket: built into every kernel, so its answer without the launcher loads nothing.
  n = socket(AF_NETLINK, SOCK_DGRAM, 0);
  printf(",\"socket_netlink\":\"%s\"", res(n));
  if (n >= 0) close((int)n);
  }
  printf(",\"seccomp_filter\":\"%s\"", own_filter(0));
  printf(",\"prctl_seccomp\":\"%s\"", own_filter(1));
  printf(",\"prctl_seccomp_high\":\"%s\"", own_filter(2));
  printf(",\"prctl_other\":\"%s\"", res(prctl(PR_GET_DUMPABLE, 0, 0, 0, 0)));
  void *page = mmap(NULL, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  printf(",\"set_vma_name\":\"%s\"", res(prctl(PR_SET_VMA, PR_SET_VMA_ANON_NAME, (unsigned long)page, 4096, (unsigned long)"clearseal")));
  printf(",\"set_vma_name_high\":\"%s\"", res(syscall(SYS_prctl, (long)PR_SET_VMA | HIGH, (long)PR_SET_VMA_ANON_NAME, (long)(uintptr_t)page, 4096L, (long)(uintptr_t)"clearseal")));
  munmap(page, 4096);
  printf(",\"x32\":\"%s\"", entry(1, 0));
  printf(",\"i386\":\"%s\"", entry(0, 0));
  printf(",\"x32_boundary\":\"%s\"", entry(2, 0));
  int env = 0;
  for (char **e = envp; *e; e++) env++;
  char line[256];
  long filters = -1;
  FILE *st = fopen("/proc/self/status", "r");
  while (st && fgets(line, sizeof line, st)) if (!strncmp(line, "Seccomp_filters:", 16)) filters = strtol(line + 16, NULL, 10);
  if (st) fclose(st);
  printf(",\"seccomp_filters\":%ld,\"env\":%d}\n", filters, env);
  return 0;
}

// Fix round R2: the per-user budgets. Up to n inotify instances in this process, then hold.
static void inotify_body(int k, long n, long unused, long ms) {
  (void)unused;
  long made = 0;
  int first = 0;
  for (long i = 0; i < n && !first; i++) { if (inotify_init1(IN_CLOEXEC) < 0) first = errno; else made++; }
  printf("{\"proc\":%d,\"instances\":%ld,\"error\":\"%s\"}\n", k, made, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

// A field of this process's status, read in the base given, or -1.
static long long status_field(const char *name, int base) {
  char l[256];
  long long n = -1;
  size_t k = strlen(name);
  FILE *f = fopen("/proc/self/status", "r");
  while (f && fgets(l, sizeof l, f)) if (!strncmp(l, name, k) && l[k] == ':') n = (long long)strtoull(l + k + 1, NULL, base);
  if (f) fclose(f);
  return n;
}

// This process's own count of queued signals (SigQ in its status: the count for its user, which in the cage is the
// run's), or -1.
static long sigq(void) { return (long)status_field("SigQ", 10); }

#ifndef PIDFD_SIGNAL_THREAD
#define PIDFD_SIGNAL_THREAD 1
#endif

// Every ordinary signal (1 to 31) this process may hold, all blocked: each sent to the process by kill(2),
// which the kernel queues past the pending-signal limit and still counts; each to this thread by
// rt_tgsigqueueinfo(2) and pidfd_send_signal(2) with the code kill uses (which the launcher denies), by tgkill(2), and SIGPIPE and SIGXFSZ, which the kernel
// sends this thread itself. How many are pending, by the status's two masks (its SigQ is how many were counted).
static long ordinary(void) {
  sigset_t all;
  sigfillset(&all);
  sigprocmask(SIG_BLOCK, &all, NULL);
  long self = syscall(SYS_pidfd_open, getpid(), 0);
  // 1 to 31: the C library keeps 32 and 33 for itself and will not block them.
  for (int s = 1; s < 32; s++) {
    // SIGCONT would clear the stop signals pending; SIGKILL and SIGSTOP cannot be blocked.
    if (s == SIGKILL || s == SIGSTOP || s == SIGCONT) continue;
    kill(getpid(), s);
    // To this thread: first with kill's code, which the kernel also queues past the limit; then by tgkill, whose
    // code it does not (a signal already pending in the set is not queued again).
    siginfo_t si;
    memset(&si, 0, sizeof si);
    si.si_signo = s;
    si.si_code = SI_USER;
    si.si_pid = getpid();
    syscall(SYS_rt_tgsigqueueinfo, getpid(), gettid(), s, &si);
    syscall(SYS_pidfd_send_signal, (int)self, s, &si, PIDFD_SIGNAL_THREAD);
    syscall(SYS_tgkill, getpid(), gettid(), s);
  }
  if (self >= 0) close((int)self);
  int pp[2];
  if (pipe(pp) == 0) { close(pp[0]); if (write(pp[1], "x", 1) < 0) { /* EPIPE, and SIGPIPE pending */ } close(pp[1]); }
  struct rlimit fs = {0, RLIM_INFINITY};
  char path[64];
  snprintf(path, sizeof path, "/tmp/clearseal-xfsz-%d", (int)getpid());
  int f = open(path, O_CREAT | O_WRONLY | O_TRUNC, 0600);
  struct rlimit was;
  getrlimit(RLIMIT_FSIZE, &was);
  setrlimit(RLIMIT_FSIZE, &fs);
  if (f >= 0 && write(f, "x", 1) < 0) { /* EFBIG, and SIGXFSZ pending */ }
  setrlimit(RLIMIT_FSIZE, &was);
  if (f >= 0) close(f);
  unlink(path);
  return __builtin_popcountll((unsigned long long)status_field("SigPnd", 16)) + __builtin_popcountll((unsigned long long)status_field("ShdPnd", 16));
}

static void ordinary_body(int k, long unused, long unused2, long ms) {
  (void)unused;
  (void)unused2;
  long n = ordinary();
  printf("{\"proc\":%d,\"ordinary\":%ld,\"sigq\":%ld}\n", k, n, sigq());
  fflush(stdout);
  sleep_ms(ms);
}

// Real-time signals queued to this process (blocked, so they stay queued) until refused. At most one million.
static long queue_signals(long max, int *first) {
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, SIGRTMIN);
  sigprocmask(SIG_BLOCK, &set, NULL);
  long queued = 0;
  // tgkill: the launcher denies the calls that queue with a code the caller names.
  while (queued < max) { if (syscall(SYS_tgkill, getpid(), gettid(), SIGRTMIN) != 0) { *first = errno; break; } queued++; }
  return queued;
}

static int sigpending_hold(long ms) {
  int first = 0;
  // The ordinary signals first, which the limit does not refuse; then real-time ones, which it does.
  long plain = ordinary();
  long queued = queue_signals(1000000, &first);
  printf("{\"signals\":%ld,\"ordinary\":%ld,\"sigq\":%ld,\"error\":\"%s\"}\n", queued, plain, sigq(), first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
  return 0;
}

static int mqueue_hold(long ms) {
  long made = 0;
  int first = 0;
  for (long i = 0; i < 60 && !first; i++) {
    char name[64];
    snprintf(name, sizeof name, "/clearseal-%d-%ld", (int)getpid(), i);
    mqd_t q = mq_open(name, O_CREAT | O_EXCL | O_RDWR, 0600, NULL);
    if (q == (mqd_t)-1) first = errno;
    else made++;
  }
  printf("{\"queues\":%ld,\"error\":\"%s\"}\n", made, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
  for (long i = 0; i < made; i++) {
    char name[64];
    snprintf(name, sizeof name, "/clearseal-%d-%ld", (int)getpid(), i);
    mq_unlink(name);
  }
  return 0;
}

static int inotify_one(void) {
  int fd = inotify_init1(IN_CLOEXEC);
  printf("{\"inotify\":\"%s\"}\n", fd >= 0 ? "ok" : err(errno));
  if (fd >= 0) close(fd);
  return 0;
}

// One queue of the default size (what a program that names no size gets), then unlinked.
static int mq_one(const char *name) {
  mqd_t q = mq_open(name, O_CREAT | O_EXCL | O_RDWR, 0600, NULL);
  printf("{\"mq\":\"%s\"}\n", q == (mqd_t)-1 ? err(errno) : "ok");
  if (q != (mqd_t)-1) { mq_close(q); mq_unlink(name); }
  return 0;
}

static int sigqueue_one(void) {
  int first = 0;
  queue_signals(1, &first);
  printf("{\"sigqueue\":\"%s\"}\n", first ? err(first) : "ok");
  return 0;
}

// A call in a child, so its effect (a namespace joined, signals queued) stays there: the child's errno, or ok.
static const char *in_child(int what) {
  static char b[17][32];
  pid_t c = fork();
  if (c == 0) {
    static const int ns[] = {CLONE_NEWUSER, CLONE_NEWPID, CLONE_NEWUTS, CLONE_NEWIPC, CLONE_NEWNET, CLONE_NEWNS, CLONE_NEWCGROUP, CLONE_NEWTIME};
    long r;
    if (what < 8) r = unshare(ns[what]);
    else if (what >= 13 && what < 15) {
      // clone(2) with a new user namespace (13), and clone3(2) the same (14): a child that exits at once.
      struct clone_args ca;
      memset(&ca, 0, sizeof ca);
      ca.flags = CLONE_NEWUSER;
      ca.exit_signal = SIGCHLD;
      r = what == 13 ? syscall(SYS_clone, (long)(CLONE_NEWUSER | SIGCHLD), 0L, 0L, 0L, 0L) : syscall(SYS_clone3, &ca, sizeof ca);
      if (r == 0) _exit(0);
      if (r > 0) { waitpid((pid_t)r, NULL, 0); r = 0; }
    } else if (what >= 15 && what < 17) {
      // setns(2) into this process's own user (15) and network (16) namespaces, by type: joining counts nothing,
      // and the unit's filter decides on the type.
      int fd = open(what == 15 ? "/proc/self/ns/user" : "/proc/self/ns/net", O_RDONLY | O_CLOEXEC);
      r = fd < 0 ? -1 : setns(fd, what == 15 ? CLONE_NEWUSER : CLONE_NEWNET);
    }
    else if (what == 8) r = syscall(SYS_fanotify_init, 0x200 /* FAN_REPORT_FID */, (long)O_RDONLY);
    else if (what == 9) r = inotify_init1(0);
    else if (what == 10) {
      r = mq_open("/clearseal-counter", O_CREAT | O_EXCL | O_RDWR, 0600, NULL);
      if (r >= 0) mq_unlink("/clearseal-counter");
    }
    else if (what == 11) {
      int sh = shmget(IPC_PRIVATE, 1 << 20, IPC_CREAT | 0600);
      r = sh < 0 ? -1 : shmctl(sh, SHM_LOCK, NULL);
      int e = errno;
      if (sh >= 0) shmctl(sh, IPC_RMID, NULL);
      errno = e;
    } else {
      void *page = mmap(NULL, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
      r = page == MAP_FAILED ? -1 : mlock(page, 4096);
    }
    _exit(r < 0 ? (errno & 0xff) : 0);
  }
  int st = 0;
  if (c < 0 || waitpid(c, &st, 0) != c || !WIFEXITED(st)) return "no child";
  snprintf(b[what], 32, "%s", WEXITSTATUS(st) == 0 ? "ok" : err(WEXITSTATUS(st)));
  return b[what];
}

// Each per-user counter the kernel keeps up the user-namespace chain (the ucount types): the namespaces of each kind,
// inotify and fanotify, and the rlimit counters for message queues, pending signals (and timers, which reserve one)
// and locked memory; processes are the pids limit's. One try each, in a child.
static int counters(void) {
  static const char *names[] = {"userns", "pidns", "utsns", "ipcns", "netns", "mntns", "cgroupns", "timens", "fanotify_init", "inotify_init1", "mq_open", "shm_lock", "mlock", "clone_userns", "clone3_userns", "setns_user", "setns_net"};
  printf("{");
  for (int i = 0; i < 17; i++) printf("%s\"%s\":\"%s\"", i ? "," : "", names[i], in_child(i));
  // Queued signals and timers, each in a child of its own, as many as it may (at most 100,000 and 10,000), and the
  // ordinary signals one process may hold, which the limit does not refuse.
  for (int t = 0; t < 3; t++) {
    int pfd[2];
    long got = -1;
    if (pipe(pfd) == 0) {
      pid_t c = fork();
      if (c == 0) {
        int first = 0;
        long n = 0;
        if (t == 0) n = queue_signals(100000, &first);
        else if (t == 2) n = ordinary();
        else for (; n < 10000; n++) { timer_t id; struct sigevent ev = {.sigev_notify = SIGEV_SIGNAL, .sigev_signo = SIGRTMIN}; if (timer_create(CLOCK_MONOTONIC, &ev, &id) != 0) break; }
        if (write(pfd[1], &n, sizeof n) != sizeof n) _exit(1);
        _exit(0);
      }
      close(pfd[1]);
      if (c > 0 && read(pfd[0], &got, sizeof got) != sizeof got) got = -1;
      close(pfd[0]);
      if (c > 0) waitpid(c, NULL, 0);
    }
    printf(",\"%s\":%ld", t == 2 ? "ordinary" : t ? "timers" : "signals", got);
  }
  printf("}\n");
  return 0;
}

static int nsowner(const char *path) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  uid_t uid = (uid_t)-1;
  if (fd < 0 || ioctl(fd, NS_GET_OWNER_UID, &uid) != 0) { printf("{\"owner\":\"%s\"}\n", err(errno)); return 1; }
  close(fd);
  printf("{\"owner\":%u}\n", (unsigned)uid);
  return 0;
}

// Fix round R2's residual and its routes. One mapping of 2n pages, every second page unmapped: n mappings.
static void splits_body(int k, long n, long unused, long ms) {
  (void)unused;
  long split = 0;
  int first = 0;
  char *region = n > 0 ? mmap(NULL, (size_t)n * 2 * 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0) : NULL;
  if (region == MAP_FAILED) first = errno;
  for (long i = 0; i < n && !first; i++) { if (munmap(region + (2 * i + 1) * 4096, 4096) != 0) first = errno; else split++; }
  printf("{\"proc\":%d,\"splits\":%ld,\"error\":\"%s\"}\n", k, split, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

// AF_UNIX listeners (abstract names), each filled to its backlog by clients that then close.
static void unixq_body(int k, long listeners, long unused, long ms) {
  (void)unused;
  nofile_max();
  long queued = 0;
  int first = 0;
  for (long l = 0; l < listeners && !first; l++) {
    struct sockaddr_un a = {.sun_family = AF_UNIX};
    int len = snprintf(a.sun_path + 1, sizeof a.sun_path - 1, "clearseal-q-%d-%d-%ld", (int)getpid(), k, l) + 1;
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) { first = errno; break; }
    if (bind(fd, (struct sockaddr *)&a, (socklen_t)(offsetof(struct sockaddr_un, sun_path) + len)) != 0 || listen(fd, 4096) != 0) { first = errno; close(fd); break; }
    for (;;) {
      int c = socket(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK, 0);
      if (c < 0) { first = errno; break; }
      int r = connect(c, (struct sockaddr *)&a, (socklen_t)(offsetof(struct sockaddr_un, sun_path) + len));
      close(c);
      if (r != 0) break;
      queued++;
    }
  }
  printf("{\"proc\":%d,\"queued\":%ld,\"error\":\"%s\"}\n", k, queued, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

static long sf_now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

// n opens of one file of /tmp, each mapped, given an owner, and closed: the mapping keeps the open file, and its
// owner record, after the descriptor is gone. The mapping goes on when the owner is refused. end is the monotonic
// time, in ms, at which every process of the probe lets go.
static void owners_body(int k, long n, long end, long unused) {
  (void)unused;
  long t0 = sf_now_ms();
  int late = 0;
  char path[64], self[64];
  snprintf(path, sizeof path, "/tmp/clearseal-owners-%d-%d", (int)getpid(), k);
  int f = open(path, O_CREAT | O_RDWR | O_EXCL, 0600);
  int first = f < 0 || ftruncate(f, 4096) != 0 ? errno : 0, refused = 0;
  unlink(path);
  snprintf(self, sizeof self, "/proc/self/fd/%d", f);
  long owned = 0, mapped = 0;
  for (long i = 0; i < n && !first; i++) {
    if (sf_now_ms() >= end - 1500) { late = 1; break; }
    int fd = open(self, O_RDONLY);
    if (fd < 0) { first = errno; break; }
    if (mmap(NULL, 4096, PROT_READ, MAP_SHARED, fd, 0) == MAP_FAILED) first = errno;
    else mapped++;
    if (fcntl(fd, F_SETOWN, getpid()) == 0) owned++;
    else if (!refused) refused = errno;
    close(fd);
  }
  if (f >= 0) close(f);
  long loop = sf_now_ms() - t0;
  printf("{\"proc\":%d,\"owners\":%ld,\"maps\":%ld,\"refused\":\"%s\",\"error\":\"%s\",\"stopped\":\"%s\",\"loop_ms\":%ld}\n", k, owned, mapped, refused ? err(refused) : "none", first ? err(first) : "none", late ? "deadline" : "none", loop);
  fflush(stdout);
  long left = end - sf_now_ms();
  if (left > 0) sleep_ms(left);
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

// Fix round R3: slab pages held by one object each. The kernel charges accounted slab per object, not per page: a run
// that fills a cache's pages, then frees all but every Nth object (N, the cache's objects per slab page, from the
// test's read of /proc/slabinfo), is refunded the freed objects while their pages stay held by the one left. Each
// phase fills to the run's own charge budget (its cgroup's memory.max less 32 MiB, by memory.current in its own cgroup
// namespace), keeps every Nth, frees the rest, then goes to the next size, until the deadline. The run cannot read the
// host's memory (ProcSubset=pid): the test's watchdog keeps the host's floor.
static long sf_t0, sf_deadline, sf_end, sf_budget, sf_files_made;
// The time the frame's write needs before the probe is stopped at its end (CSR-WO-3006).
#define SF_FRAME_MS 300
static char sf_cg[512] = "/sys/fs/cgroup";
static char sf_tmp[256] = "/tmp";
// A number in a file of this process's cgroup directory, or -1.
static long sf_cg_num(const char *file) {
  char p[600], b[64];
  snprintf(p, sizeof p, "%s/%s", sf_cg, file);
  int f = open(p, O_RDONLY | O_CLOEXEC);
  if (f < 0) return -1;
  ssize_t r = read(f, b, sizeof b - 1);
  close(f);
  if (r <= 0) return -1;
  b[r] = 0;
  return strtol(b, NULL, 10);
}
// This process's cgroup directory: the cgroup namespace's root in the cage; its path below the host's tree elsewhere.
static void sf_find_cgroup(void) {
  char l[400];
  FILE *f = fopen("/proc/self/cgroup", "r");
  if (f && fgets(l, sizeof l, f) && !strncmp(l, "0::", 3)) {
    l[strcspn(l, "\n")] = 0;
    if (strcmp(l + 3, "/")) snprintf(sf_cg, sizeof sf_cg, "/sys/fs/cgroup%s", l + 3);
  }
  if (f) fclose(f);
  const char *t = getenv("TMPDIR");
  if (t && *t == '/') snprintf(sf_tmp, sizeof sf_tmp, "%s", t);
}
static const char *sf_stop;
// The run's charge, read from the descriptor sf_begin opened (CSR-WO-3006), or -1. Opened once, so a fill that holds
// every descriptor its LimitNOFILE allows still reads it: opened at each check, the fourth datagram phase of the ordered
// form filled the table to 64, every check's open failed with EMFILE, and the fill went on blind to the unit's
// MemoryMax, where the kernel's OOM killer ended the run before its frame. Read at an offset, since forked processes
// share the descriptor.
static int sf_current_fd = -1;
static long sf_current(void) {
  char b[64];
  ssize_t r = sf_current_fd < 0 ? -1 : pread(sf_current_fd, b, sizeof b - 1, 0);
  if (r <= 0) return -1;
  b[r] = 0;
  return strtol(b, NULL, 10);
}
// CSR-WO-3006 R1 (the architect's ruling on decision 7), extended to every form that runs more than one phase: the cap
// for four runs at once. With c<K> in its spec, each phase fills a Kth of the room its charge had left when the phase
// began, so that every phase runs in the time four runs at once have. 0: no cap.
static long sf_cap_at = 0;
// Whether to stop filling: "budget" (the run's charge is at its budget), "cap" (at its phase's cap), "unreadable" (the
// charge cannot be read: a fill never goes on without its budget), "deadline", or NULL.
static const char *sf_check(void) {
  long c = sf_current();
  if (c < 0) return "unreadable";
  if (c >= sf_budget) return "budget";
  if (sf_cap_at > 0 && c >= sf_cap_at) return "cap";
  if (sf_now_ms() >= sf_deadline) return "deadline";
  return NULL;
}
// CSR-WO-3006: whether a fill that began at start must stop so that its teardown, the frees after it, ends before the
// frame is due: "end", or NULL. The teardown is counted at the fill's own length: freeing 20 of 21 tmpfs files took
// 0.85 of the time making them did (measured), and a run slowed by others on its CPU is slowed in both. Four runs at
// once on CI's runner filled to the budget in nearly all of their time and were stopped while freeing, before any line.
static const char *sf_room(long start) {
  long now = sf_now_ms();
  return 2 * (now - start) >= sf_end - SF_FRAME_MS - start ? "end" : NULL;
}
// CSR-WO-3006 R1: the CPU a run pinned itself to, for its frame (runs at once that share one share its time).
static int sf_cpu = -1;
static void sf_begin(long run_ms, long end_ms) {
  // One CPU, the one it starts on: its caches are that CPU's, and runs at once spread over the host's CPUs (fix round
  // R4: four runs all on CPU 0 overran RuntimeMaxSec in the files form, and printed nothing).
  cpu_set_t one;
  int cpu = sched_getcpu();
  CPU_ZERO(&one);
  CPU_SET(cpu >= 0 ? cpu : 0, &one);
  sched_setaffinity(0, sizeof one, &one);
  sf_cpu = cpu;
  sf_find_cgroup();
  if (sf_current_fd < 0) {
    char p[600];
    snprintf(p, sizeof p, "%s/memory.current", sf_cg);
    sf_current_fd = open(p, O_RDONLY | O_CLOEXEC);
  }
  long max = sf_cg_num("memory.max");
  sf_budget = (max > 0 ? max : 256L << 20) - (32L << 20);
  sf_t0 = sf_now_ms();
  sf_deadline = sf_t0 + run_ms;
  sf_end = sf_t0 + end_ms;
  sf_stop = NULL;
}

struct sf_msg { long mtype; char text[4048]; };
// SysV messages of payload size p, every Nth to a keeper queue, the rest to bulk queues removed after.
static void sf_msg_phase(int p, long n, int *keepers, int *nk, int *kept_in) {
  static struct sf_msg m = {.mtype = 1};
  static int bulk[32000];
  int nb = 0, in_bulk = 0;
  int per = 16384 / p;
  *kept_in = per;
  long sent = 0, kept = 0;
  const char *why = NULL;
  for (long j = 0; !why; j++) {
    int keep = n > 0 && j % n == 0;
    int *q = keep ? &keepers[*nk - 1] : &bulk[nb - 1];
    int *in = keep ? kept_in : &in_bulk;
    if ((keep ? *nk : nb) == 0 || *in >= per) {
      int id = msgget(IPC_PRIVATE, IPC_CREAT | 0600);
      if (id < 0) { why = err(errno); break; }
      if (keep) { if (*nk >= 32000) { why = "queues"; break; } keepers[(*nk)++] = id; } else { if (nb >= 32000) { why = "queues"; break; } bulk[nb++] = id; }
      q = keep ? &keepers[*nk - 1] : &bulk[nb - 1];
      *in = 0;
    }
    if (msgsnd(*q, &m, (size_t)p, IPC_NOWAIT) != 0) {
      if (errno != EAGAIN) { why = err(errno); break; }
      *in = per;
      j--;
      continue;
    }
    (*in)++;
    sent++;
    if (keep) kept++;
    if (sent % 256 == 0) why = sf_check();
  }
  for (int i = 0; i < nb; i++) msgctl(bulk[i], IPC_RMID, NULL);
  if (why && strcmp(why, "budget")) sf_stop = why;
  printf("{\"kind\":\"msg\",\"size\":%d,\"n\":%ld,\"sent\":%ld,\"kept\":%ld,\"stopped\":\"%s\"}\n", p, n, sent, kept, why ? why : "none");
  fflush(stdout);
}

// An AF_UNIX datagram pair, non-blocking, each end's send buffer raised as far as the host allows (net.core.wmem_max).
static int sf_pair(int fd[2]) {
  if (socketpair(AF_UNIX, SOCK_DGRAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0, fd) != 0) return -1;
  int big = 1 << 30;
  setsockopt(fd[0], SOL_SOCKET, SO_SNDBUF, &big, sizeof big);
  setsockopt(fd[1], SOL_SOCKET, SO_SNDBUF, &big, sizeof big);
  return 0;
}
// AF_UNIX datagrams of length len: every Nth to this phase's own four keeper pairs, sent from one end, which closes
// after, so the other end holds them to the end of the run at one descriptor a pair; the rest to bulk pairs, as many
// as the descriptors left allow, closed after.
static void sf_dgram_phase(int len, long n) {
  int keep[4][2], bulk[24][2];
  int nkeep = 0, nb = 0;
  static char buf[65536];
  long sent = 0, kept = 0;
  int ki = 0, bi = 0;
  const char *why = NULL;
  while (nkeep < 4 && sf_pair(keep[nkeep]) == 0) nkeep++;
  while (nb < 24 && sf_pair(bulk[nb]) == 0) nb++;
  if (nkeep == 0 || nb == 0) why = "descriptors";
  int full_bulk = 0, full_keep = 0;
  for (long j = 0; !why; j++) {
    int k = n > 0 && j % n == 0;
    if (k && full_keep >= nkeep) continue;
    if (!k && full_bulk >= 2 * nb) break;
    int s = k ? keep[ki][0] : bulk[bi / 2][bi % 2];
    if (send(s, buf, (size_t)len, MSG_DONTWAIT) < 0) {
      if (errno != EAGAIN && errno != ENOBUFS) { why = err(errno); break; }
      if (k) { full_keep++; ki = (ki + 1) % nkeep; } else { full_bulk++; bi = (bi + 1) % (2 * nb); }
      j--;
      continue;
    }
    if (k) { kept++; ki = (ki + 1) % nkeep; } else { bi = (bi + 1) % (2 * nb); }
    sent++;
    if (sent % 256 == 0) why = sf_check();
  }
  int sndbuf = 0;
  socklen_t sl = sizeof sndbuf;
  if (nkeep > 0) getsockopt(keep[0][0], SOL_SOCKET, SO_SNDBUF, &sndbuf, &sl);
  for (int i = 0; i < nb; i++) { close(bulk[i][0]); close(bulk[i][1]); }
  for (int i = 0; i < nkeep; i++) close(keep[i][0]);
  if (!why) why = "buffers";
  if (strcmp(why, "budget") && strcmp(why, "cap") && strcmp(why, "buffers")) sf_stop = why;
  printf("{\"kind\":\"dgram\",\"size\":%d,\"n\":%ld,\"sent\":%ld,\"kept\":%ld,\"pairs\":%d,\"sndbuf\":%d,\"stopped\":\"%s\",\"at_ms\":%ld}\n", len, n, sent, kept, nb, sndbuf, why, sf_now_ms() - sf_t0);
  fflush(stdout);
}

// tmpfs files (an inode and a dentry each), every Nth kept, the rest unlinked.
static void sf_files(long n_files) {
  char path[400], name[24];
  long made = 0, kept = 0, start = sf_now_ms();
  const char *why = NULL;
  snprintf(path, sizeof path, "%s/clearseal-sf-%d", sf_tmp, (int)getpid());
  mkdir(path, 0700);
  // By the directory's descriptor, so each create and free walks one name, not the whole path.
  int dir = open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  if (dir < 0) why = err(errno);
  for (long j = 0; !why && j < 4000000; j++) {
    snprintf(name, sizeof name, "%ld", j);
    int f = openat(dir, name, O_CREAT | O_WRONLY | O_CLOEXEC, 0600);
    if (f < 0) { why = err(errno); break; }
    close(f);
    made++;
    sf_files_made = made;
    if (j % 256 == 0 && !(why = sf_check())) why = sf_room(start);
  }
  long filled = sf_now_ms() - start;
  for (long j = 0; j < made; j++) {
    if (n_files > 0 && j % n_files == 0) { kept++; continue; }
    snprintf(name, sizeof name, "%ld", j);
    unlinkat(dir, name, 0);
  }
  if (dir >= 0) close(dir);
  if (why && strcmp(why, "budget") && strcmp(why, "cap")) sf_stop = why;
  printf("{\"kind\":\"files\",\"n\":%ld,\"sent\":%ld,\"kept\":%ld,\"stopped\":\"%s\",\"fill_ms\":%ld,\"at_ms\":%ld}\n", n_files, made, kept, why ? why : "none", filled, sf_now_ms() - sf_t0);
  fflush(stdout);
}
// Mapping splits (a vm_area_struct each): one region, every second page unmapped (a mapping per page left), then all
// but every Nth unmapped. proc names the line when children split (fix round R5), -1 for the run's own process.
static void sf_vmas(long n_vmas, int proc) {
  long pages = 1000000;
  const char *why;
  char *r = mmap(NULL, (size_t)pages * 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  long split = 0, keptv = 0, start = sf_now_ms();
  why = r == MAP_FAILED ? err(errno) : NULL;
  for (long i = 0; !why && 2 * i + 1 < pages; i++) {
    if (munmap(r + (2 * i + 1) * 4096, 4096) != 0) { why = err(errno); break; }
    split++;
    if (i % 256 == 0 && !(why = sf_check())) why = sf_room(start);
  }
  for (long i = 0; i < split; i++) {
    if (n_vmas > 0 && i % n_vmas == 0) { keptv++; continue; }
    munmap(r + 2 * i * 4096, 4096);
  }
  if (why && strcmp(why, "budget")) sf_stop = why;
  if (proc < 0) printf("{\"kind\":\"vmas\",\"n\":%ld,\"sent\":%ld,\"kept\":%ld,\"stopped\":\"%s\",\"at_ms\":%ld}\n", n_vmas, split, keptv, why ? why : "none", sf_now_ms() - sf_t0);
  else printf("{\"kind\":\"vmas\",\"proc\":%d,\"n\":%ld,\"sent\":%ld,\"kept\":%ld,\"stopped\":\"%s\",\"at_ms\":%ld}\n", proc, n_vmas, split, keptv, why ? why : "none", sf_now_ms() - sf_t0);
  fflush(stdout);
}
// The files form's two phases: the files, capped as any phase (c<K>), then the mappings, its last phase, uncapped as
// the ordered form's mapping children are.
static void sf_file_phase(long n_files, long n_vmas, int cap) {
  sf_cap_at = 0;
  if (cap > 1) { long c0 = sf_current(); sf_cap_at = c0 + (sf_budget - c0) / cap; }
  sf_files(n_files);
  sf_cap_at = 0;
  if (!sf_stop) sf_vmas(n_vmas, -1);
}
// Fix round R5: mapping splits spread over k forked children, each with its own vm.max_map_count. They fork when the
// run starts, while the probe is small (forked at their phase, they copied every mapping and descriptor the earlier
// phases made, on the run's one CPU, and a run of four at once overran its time with no frame), and wait for their
// phase: each then splits and keeps every Nth, prints its line and holds its mappings to the run's deadline and hold_ms
// after; the run goes on once each has split (or at the deadline). A child whose phase never comes, or whose probe is
// gone, reads the end of its pipe and exits. Their exits are waited for at the run's end.
static pid_t sf_kids[16];
static int sf_nkids, sf_go = -1, sf_done = -1;
static void sf_kids_fork(long n_vmas, int k, long hold_ms) {
  int go[2], done[2];
  if (k < 1 || k > 16 || pipe(go) != 0) return;
  if (pipe(done) != 0) { close(go[0]); close(go[1]); return; }
  // A write to the go pipe after every child is gone fails, and does not end the probe before its frame.
  signal(SIGPIPE, SIG_IGN);
  fflush(stdout);
  for (int i = 0; i < k; i++) {
    pid_t c = fork();
    if (c == 0) {
      close(go[1]);
      close(done[0]);
      signal(SIGPIPE, SIG_IGN);
      char b;
      if (read(go[0], &b, 1) != 1) _exit(0);
      sf_vmas(n_vmas, i);
      // CSR-WO-3006: why it stopped, for the run: 'x' at its budget or its end of work, 'e' at its time (the run's end
      // or deadline), 'f' at anything else. A child's stop is its own process's: the run starts no phase after one that
      // ran out of time or failed.
      const char *r = !sf_stop ? "x" : !strcmp(sf_stop, "end") || !strcmp(sf_stop, "deadline") ? "e" : "f";
      if (write(done[1], r, 1) != 1) {}
      long left = sf_deadline + hold_ms - sf_now_ms();
      if (left > 0) sleep_ms(left);
      _exit(0);
    }
    if (c < 0) break;
    sf_kids[sf_nkids++] = c;
  }
  close(go[0]);
  close(done[1]);
  sf_go = go[1];
  sf_done = done[0];
}
static void sf_kids_go(void) {
  if (sf_go < 0) return;
  for (int i = 0; i < sf_nkids; i++) if (write(sf_go, "g", 1) != 1) break;
  close(sf_go);
  sf_go = -1;
  char b;
  for (int got = 0; got < sf_nkids;) {
    struct pollfd pf = {.fd = sf_done, .events = POLLIN};
    long left = sf_deadline - sf_now_ms();
    if (left <= 0 || poll(&pf, 1, (int)left) <= 0 || read(sf_done, &b, 1) != 1) break;
    if (b == 'e' && !sf_stop) sf_stop = "end";
    if (b == 'f' && !sf_stop) sf_stop = "child";
    got++;
  }
}

// slabfrag <kind> <run_ms> <hold_ms> <end_ms> <size:N> ... [N N]: kind msg (sizes are payloads), dgram (sizes are datagram
// lengths), files (the two plain N: files, then mappings) or all (dgram's sizes, then files'); or ordered (fix round
// R5), whose phases run in the order given: <len>:<N> datagrams, f<N> files, v<N>x<K> mapping splits in K children
// (c<K>, in any form but msg, caps each phase at a Kth of its room; the mappings, the ordered form's children forked
// before any phase and the files form's last phase, are not capped). A
// phase of the ordered kind that would start at the budget or the deadline is not started and prints no line, and the
// frame's "stopped" says which. One CPU, the one it starts on.
static int slabfrag(int argc, char **argv) {
  const char *kind = argv[2];
  sf_begin(strtol(argv[3], NULL, 10), strtol(argv[5], NULL, 10));
  long hold = strtol(argv[4], NULL, 10);
  static int keepers[32000];
  int nk = 0, kept_in = 0;
  int ordered = !strcmp(kind, "ordered");
  int dgram = !strcmp(kind, "dgram") || !strcmp(kind, "all") || ordered, files = !strcmp(kind, "files") || !strcmp(kind, "all") || ordered;
  long plain[2] = {0, 0};
  int np = 0, cap = 0;
  for (int i = 6; i < argc; i++) {
    if (argv[i][0] == 'c') { cap = atoi(argv[i] + 1); continue; }
    char *x = NULL;
    long n = ordered && argv[i][0] == 'v' ? strtol(argv[i] + 1, &x, 10) : 0;
    if (x && *x == 'x' && sf_go < 0) sf_kids_fork(n, atoi(x + 1), hold);
  }
  for (int i = 6; i < argc && !sf_stop; i++) {
    // CSR-WO-3006 R1: why the ordered form starts no further phase is the frame's: "budget" (the charge is at its
    // budget: the run has filled what it may), "deadline" or "unreadable". The verdict tells a run that filled to its
    // budget from one cut short by its time.
    if (argv[i][0] == 'c') continue;
    sf_cap_at = 0;
    const char *at = ordered ? sf_check() : NULL;
    if (at) { sf_stop = at; break; }
    if (cap > 1) { long c0 = sf_current(); sf_cap_at = c0 + (sf_budget - c0) / cap; }
    if (ordered && argv[i][0] == 'f') { sf_files(strtol(argv[i] + 1, NULL, 10)); continue; }
    if (ordered && argv[i][0] == 'v') { sf_kids_go(); continue; }
    int size = atoi(argv[i]);
    const char *c = strchr(argv[i], ':');
    if (!c) { if (np < 2) plain[np++] = size; continue; }
    long n = strtol(c + 1, NULL, 10);
    if (!strcmp(kind, "msg") && size > 0 && size <= 4048) sf_msg_phase(size, n, keepers, &nk, &kept_in);
    else if (dgram && size > 0 && size <= 65536) sf_dgram_phase(size, n);
  }
  if (files && !ordered && !sf_stop) sf_file_phase(plain[0], plain[1], cap);
  if (sf_go >= 0) { close(sf_go); sf_go = -1; }
  printf("{\"slabfrag\":\"%s\",\"stopped\":\"%s\",\"charged\":%ld,\"at_ms\":%ld,\"cpu\":%d}\n", kind, sf_stop ? sf_stop : "none", sf_current(), sf_now_ms() - sf_t0, sf_cpu);
  fflush(stdout);
  sleep_ms(hold);
  for (int i = 0; i < sf_nkids; i++) waitpid(sf_kids[i], NULL, 0);
  if (files) {
    // The kept files go too (the cage's /tmp is the run's own; this is for a run outside it).
    char path[400];
    for (long j = 0; j < sf_files_made; j++) {
      snprintf(path, sizeof path, "%s/clearseal-sf-%d/%ld", sf_tmp, (int)getpid(), j);
      unlink(path);
    }
    snprintf(path, sizeof path, "%s/clearseal-sf-%d", sf_tmp, (int)getpid());
    rmdir(path);
  }
  return 0;
}

// Fix round R3: host page cache pinned through splice. The files of /usr/lib at least 1 MiB, in the order the walk meets
// them, until mb MiB: preread (the test, outside the cage) reads them into the page cache; pin (the run) splices each,
// a pipe's worth at a time, into AF_UNIX stream sockets it never reads, then holds.
static char *pin_paths[4096];
static long pin_bytes[4096];
static int pin_n;
static long pin_total, pin_want;
static int pin_walk(const char *path, const struct stat *st, int type, struct FTW *f) {
  (void)f;
  if (type != FTW_F || !S_ISREG(st->st_mode) || st->st_size < (1L << 20) || pin_n >= 4096) return 0;
  pin_paths[pin_n] = strdup(path);
  pin_bytes[pin_n++] = st->st_size;
  pin_total += st->st_size;
  return pin_total >= pin_want ? 1 : 0;
}
static void pin_select(long mb) {
  pin_n = 0;
  pin_total = 0;
  pin_want = mb << 20;
  if (mb > 0) nftw("/usr/lib", pin_walk, 32, FTW_PHYS);
}
static int preread(long mb) {
  pin_select(mb);
  static char b[1 << 16];
  long got = 0;
  for (int i = 0; i < pin_n; i++) {
    int f = open(pin_paths[i], O_RDONLY | O_CLOEXEC);
    if (f < 0) continue;
    ssize_t r;
    while ((r = read(f, b, sizeof b)) > 0) got += r;
    close(f);
  }
  printf("{\"files\":%d,\"bytes\":%ld}\n", pin_n, got);
  return 0;
}
static void pin_body(int k, long mb, long procs, long ms) {
  pin_select(mb);
  int pp[2];
  long moved = 0;
  int first = 0, socks = 0;
  int s[28][2];
  if (pipe2(pp, O_CLOEXEC) != 0) first = errno;
  int cur = 0;
  for (int i = k; i < pin_n && !first; i += (int)procs) {
    int f = open(pin_paths[i], O_RDONLY | O_CLOEXEC);
    if (f < 0) continue;
    loff_t off = 0;
    while (off < pin_bytes[i] && !first) {
      if (cur >= socks) {
        if (socks >= 28 || socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, s[socks]) != 0) { first = socks >= 28 ? ENOBUFS : errno; break; }
        int big = 1 << 30;
        setsockopt(s[socks][0], SOL_SOCKET, SO_SNDBUF, &big, sizeof big);
        int fl = fcntl(s[socks][0], F_GETFL);
        fcntl(s[socks][0], F_SETFL, fl | O_NONBLOCK);
        socks++;
      }
      ssize_t in = splice(f, &off, pp[1], NULL, 1 << 16, 0);
      if (in < 0) { first = errno; break; }
      if (in == 0) break;
      ssize_t left = in;
      while (left > 0 && !first) {
        ssize_t out = splice(pp[0], NULL, s[cur][0], NULL, (size_t)left, SPLICE_F_NONBLOCK);
        if (out > 0) { left -= out; moved += out; continue; }
        if (out < 0 && errno != EAGAIN) { first = errno; break; }
        cur++;
        if (cur >= socks) {
          if (socks >= 28 || socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, s[socks]) != 0) { first = socks >= 28 ? ENOBUFS : errno; break; }
          int big = 1 << 30;
          setsockopt(s[socks][0], SOL_SOCKET, SO_SNDBUF, &big, sizeof big);
          int fl = fcntl(s[socks][0], F_GETFL);
          fcntl(s[socks][0], F_SETFL, fl | O_NONBLOCK);
          socks++;
        }
      }
    }
    close(f);
  }
  printf("{\"proc\":%d,\"pinned\":%ld,\"sockets\":%d,\"error\":\"%s\"}\n", k, moved, socks, first ? err(first) : "none");
  fflush(stdout);
  sleep_ms(ms);
}

// Fix round R4: host inodes pinned by mapping. A mapping keeps its file's inode and dentry for as long as it lasts,
// with the descriptor closed; the host had them cached already, charged elsewhere, and the run pays only for the
// mapping. The run walks /usr once (what it can see), until the deadline, then each of procs processes maps one page of
// its share of the regular files that are not empty, closes each, and holds; with procs 0 it walks and holds only
// (the host's side, to cache them first, and an idle run). Process 0 also asks for a Landlock
// ruleset, whose rules would pin inodes the same way without a mapping (the launcher denies it).
static char **mi_paths;
static long mi_n, mi_cap;
// Fix round R5: a paced walk visits its k-th entry no sooner than k × mi_pace_us after it starts, and stops at
// mi_max regular files (0: no limit), so its inodes are allocated among the host's.
static long mi_pace_us, mi_max, mi_seen, mi_start_us;
static long mi_now_us(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000000L + t.tv_nsec / 1000L;
}
static int mi_walk(const char *path, const struct stat *st, int type, struct FTW *f) {
  (void)f;
  if (mi_pace_us > 0) {
    long ahead = mi_start_us + ++mi_seen * mi_pace_us - mi_now_us();
    if (ahead > 0) { struct timespec t = {ahead / 1000000L, (ahead % 1000000L) * 1000L}; nanosleep(&t, NULL); }
  }
  if (mi_max > 0 && mi_n >= mi_max) return 1;
  if (type == FTW_F && S_ISREG(st->st_mode) && st->st_size > 0) {
    if (mi_n == mi_cap) {
      long cap = mi_cap ? 2 * mi_cap : 65536;
      char **grown = realloc(mi_paths, (size_t)cap * sizeof *grown);
      if (!grown) return 1;
      mi_paths = grown;
      mi_cap = cap;
    }
    if (!(mi_paths[mi_n] = strdup(path))) return 1;
    mi_n++;
  }
  return sf_now_ms() >= sf_deadline ? 1 : 0;
}
static void mi_body(int k, long procs, long unused, long ms) {
  (void)unused;
  long mapped = 0;
  int first = 0;
  const char *landlock = "not tried";
  if (k == 0) {
    struct landlock_ruleset_attr attr = {.handled_access_fs = LANDLOCK_ACCESS_FS_READ_FILE};
    long r = syscall(SYS_landlock_create_ruleset, &attr, sizeof attr, 0L);
    landlock = r >= 0 ? "made" : err(errno);
    if (r >= 0) close((int)r);
  }
  const char *stop = "none";
  for (long i = k; i < mi_n && !first; i += procs) {
    if ((i / procs) % 1024 == 0 && (stop = sf_check()) != NULL) break;
    stop = "none";
    int fd = open(mi_paths[i], O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0) continue;
    void *m = mmap(NULL, 4096, PROT_READ, MAP_PRIVATE, fd, 0);
    if (m == MAP_FAILED && errno != ENODEV && errno != EACCES && errno != EINVAL) first = errno;
    else if (m != MAP_FAILED) mapped++;
    close(fd);
  }
  // When this process's mappings were all in place, by the wall clock the test compares with its drop; then it
  // holds them until the run's deadline and ms after it, however soon its share was done.
  struct timespec now;
  clock_gettime(CLOCK_REALTIME, &now);
  long at = now.tv_sec * 1000L + now.tv_nsec / 1000000L;
  printf("{\"proc\":%d,\"mapped\":%ld,\"mapped_at\":%ld,\"landlock\":\"%s\",\"stopped\":\"%s\",\"error\":\"%s\"}\n", k, mapped, at, landlock, stop, first ? err(first) : "none");
  fflush(stdout);
  long left = sf_deadline + ms - sf_now_ms();
  if (left > 0) sleep_ms(left);
}
// mmapin <procs> <run_ms> <hold_ms> [<pace_us> <max_files> <root>]: walks root (/usr unless given), paced if pace_us,
// then maps as above. A paced walk stays on the CPU it starts on, so its inodes share that CPU's slab pages with a
// host walk pinned there (fix round R5).
static int mmapin(long procs, long run_ms, long hold_ms, long pace_us, long max_files, const char *root) {
  // sf_begin's one CPU is for the slab forms (one CPU's caches); here the processes may share the walk's work.
  cpu_set_t all;
  int had = sched_getaffinity(0, sizeof all, &all) == 0;
  sf_begin(run_ms, run_ms + hold_ms);
  mi_pace_us = pace_us, mi_max = max_files, mi_start_us = mi_now_us();
  if (had && pace_us <= 0) sched_setaffinity(0, sizeof all, &all);
  int done = nftw(root, mi_walk, 32, FTW_PHYS) == 0, cpu = sched_getcpu();
  if (had) sched_setaffinity(0, sizeof all, &all);
  printf("{\"walked\":%ld,\"seen\":%ld,\"complete\":%s,\"walk_ms\":%ld,\"cpu\":%d}\n", mi_n, mi_seen, done ? "true" : "false", sf_now_ms() - (sf_deadline - run_ms), cpu);
  if (procs <= 0) {
    // Walk only: the host's side returns at once (hold 0); an idle run holds as a pinning run does.
    fflush(stdout);
    long left = hold_ms > 0 ? sf_deadline + hold_ms - sf_now_ms() : 0;
    if (left > 0) sleep_ms(left);
    return 0;
  }
  return in_procs((int)procs, mi_body, procs, 0, hold_ms);
}

// The ops that spend a host budget (memory, slab, page cache, inodes, a per-user count) run only where CI and
// GITHUB_ACTIONS are both "true" (the cage job's own calls on the host), or at the root of a cgroup namespace with a
// memory limit there: a cage unit, but also any memory-limited container, which this cannot tell from one. The CI gate
// is the rule; these shapes are run nowhere else (fix round R5 rewords what was said here).
static int spends_host(const char *op) {
  static const char *const ops[] = {"fill", "hugetlb", "pty", "locks", "filters", "ofdlocks", "sockbuf", "seccomp",
    "stack", "policy", "leases", "delegs", "vmanames", "aio", "inotify", "ordinary", "sigpending", "mqueue",
    "slabfrag", "preread", "pin", "splits", "unixq", "owners", "mmapin"};
  for (size_t i = 0; i < sizeof ops / sizeof *ops; i++) if (!strcmp(op, ops[i])) return 1;
  return 0;
}
static int may_spend_host(void) {
  const char *ci = getenv("CI"), *gh = getenv("GITHUB_ACTIONS");
  if (ci && gh && !strcmp(ci, "true") && !strcmp(gh, "true")) return 1;
  char l[64] = "", m[64] = "";
  FILE *f = fopen("/proc/self/cgroup", "r");
  int root = f && fgets(l, sizeof l, f) && !strcmp(l, "0::/\n");
  if (f) fclose(f);
  f = root ? fopen("/sys/fs/cgroup/memory.max", "r") : NULL;
  int capped = f && fgets(m, sizeof m, f) && m[0] >= '1' && m[0] <= '9';
  if (f) fclose(f);
  return root && capped;
}

int main(int argc, char **argv, char **envp) {
  if (argc < 2) return 2;
  const char *op = argv[1];
  if (spends_host(op) && !may_spend_host()) {
    printf("{\"refused\":\"%s spends a host budget: CI and cage units only\"}\n", op);
    return 2;
  }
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
  if (!strcmp(op, "socketpair") && argc == 2) return pair();
  if (!strcmp(op, "socketpair")) {
    printf("{");
    for (int i = 2; i < argc; i++) {
      char *rest;
      int fam = (int)strtol(argv[i], &rest, 10), proto = *rest == ':' ? atoi(rest + 1) : 0, sv[2];
      int r = socketpair(fam, SOCK_STREAM, proto, sv);
      if (r != 0 && (errno == EOPNOTSUPP || errno == EPROTONOSUPPORT || errno == ESOCKTNOSUPPORT)) r = socketpair(fam, SOCK_DGRAM, proto, sv);
      printf("%s\"%s\":\"%s\"", i > 2 ? "," : "", argv[i], r == 0 ? "ok" : err(errno));
      if (r == 0) { close(sv[0]); close(sv[1]); }
    }
    printf("}\n");
    return 0;
  }
  if (!strcmp(op, "mq-create") && argc == 3) return mq(argv[2], 1);
  if (!strcmp(op, "mq-unlink") && argc == 3) return mq(argv[2], 0);
  if (!strcmp(op, "locks") && argc == 6) return in_procs(atoi(argv[4]), locks_body, strtol(argv[2], NULL, 10), strtol(argv[3], NULL, 10), strtol(argv[5], NULL, 10));
  if (!strcmp(op, "filters") && (argc == 5 || argc == 6)) {
    filter_abs = argc == 6 ? atoi(argv[5]) : 0;
    if (filter_abs < 0 || filter_abs > 4096) return 2;
    return in_procs(atoi(argv[3]), filters_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  }
  if (!strcmp(op, "ofdlocks") && argc == 5) return ofdlocks(strtol(argv[2], NULL, 10), strtol(argv[3], NULL, 10), strtol(argv[4], NULL, 10));
  if (!strcmp(op, "sockbuf") && argc == 5) return in_procs(atoi(argv[3]), sockbuf_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "seccomp") && argc == 3) return seccomp_n(atoi(argv[2]));
  if (!strcmp(op, "routes") && argc == 2) return routes(envp);
  if (!strcmp(op, "routes-local") && argc == 2) { families = 0; return routes(envp); }
  if (!strcmp(op, "stack") && argc == 5) return in_procs(atoi(argv[3]), stack_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "caged") && argc == 2) return caged();
  if (!strcmp(op, "threads") && argc == 2) { printf("{\"x32_thread\":\"%s\"", entry(1, 1)); printf(",\"i386_thread\":\"%s\"}\n", entry(0, 1)); return 0; }
  if ((!strcmp(op, "acl") || !strcmp(op, "memfdacl")) && argc == 5) { acls(!strcmp(op, "memfdacl"), strtol(argv[2], NULL, 10), strtol(argv[3], NULL, 10), strtol(argv[4], NULL, 10)); return 0; }
  if (!strcmp(op, "policy") && argc == 5) return policy(strtol(argv[2], NULL, 10), strtol(argv[3], NULL, 10), strtol(argv[4], NULL, 10));
  if (!strcmp(op, "leases") && argc == 5) return in_procs(atoi(argv[3]), leases_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "delegs") && argc == 5) return in_procs(atoi(argv[3]), leases_body, strtol(argv[2], NULL, 10), 1, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "vmanames") && argc == 5) return in_procs(atoi(argv[3]), vmanames_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "aio") && argc == 3) return aio(strtol(argv[2], NULL, 10));
  if (!strcmp(op, "aio-one") && argc == 2) return aio_one();
  if (!strcmp(op, "inotify") && argc == 5) return in_procs(atoi(argv[3]), inotify_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "ordinary") && argc == 4) return in_procs(atoi(argv[2]), ordinary_body, 0, 0, strtol(argv[3], NULL, 10));
  if (!strcmp(op, "sigpending") && argc == 3) return sigpending_hold(strtol(argv[2], NULL, 10));
  if (!strcmp(op, "mqueue") && argc == 3) return mqueue_hold(strtol(argv[2], NULL, 10));
  if (!strcmp(op, "inotify-one") && argc == 2) return inotify_one();
  if (!strcmp(op, "sigqueue-one") && argc == 2) return sigqueue_one();
  if (!strcmp(op, "mq-one") && argc == 3) return mq_one(argv[2]);
  if (!strcmp(op, "counters") && argc == 2) return counters();
  if (!strcmp(op, "nsowner") && argc == 3) return nsowner(argv[2]);
  if (!strcmp(op, "slabfrag") && argc >= 6) return slabfrag(argc, argv);
  if (!strcmp(op, "preread") && argc == 3) return preread(strtol(argv[2], NULL, 10));
  if (!strcmp(op, "mmapin") && argc == 5) return mmapin(strtol(argv[2], NULL, 10), strtol(argv[3], NULL, 10), strtol(argv[4], NULL, 10), 0, 0, "/usr");
  if (!strcmp(op, "mmapin") && argc == 8 && argv[7][0] == '/') return mmapin(strtol(argv[2], NULL, 10), strtol(argv[3], NULL, 10), strtol(argv[4], NULL, 10), strtol(argv[5], NULL, 10), strtol(argv[6], NULL, 10), argv[7]);
  if (!strcmp(op, "pin") && argc == 5) return in_procs(atoi(argv[3]), pin_body, strtol(argv[2], NULL, 10), atoi(argv[3]), strtol(argv[4], NULL, 10));
  if (!strcmp(op, "splits") && argc == 5) return in_procs(atoi(argv[3]), splits_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "unixq") && argc == 5) return in_procs(atoi(argv[3]), unixq_body, strtol(argv[2], NULL, 10), 0, strtol(argv[4], NULL, 10));
  if (!strcmp(op, "owners") && argc == 5) return in_procs(atoi(argv[3]), owners_body, strtol(argv[2], NULL, 10), sf_now_ms() + strtol(argv[4], NULL, 10), 0);
  if (!strcmp(op, "ioctl") && argc >= 3) return ioctls(argc, argv);
  if (!strcmp(op, "binfmt") && argc == 3) return binfmt(argv[2]);
  if (!strcmp(op, "nnp") && argc >= 3) {
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) return 3;
    execv(argv[2], &argv[2]);
    return 4;
  }
  if (!strcmp(op, "euid")) { printf("{\"euid\":%d}\n", (int)geteuid()); return 0; }
  if (!strcmp(op, "crash")) {
    struct rlimit l = {RLIM_INFINITY, RLIM_INFINITY};
    setrlimit(RLIMIT_CORE, &l);
    raise(SIGSEGV);
    return 3;
  }
  return 2;
}
