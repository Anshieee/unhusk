/* macOS: starts a program and prints its pid and the milliseconds until its first window is on screen. */
#include <ApplicationServices/ApplicationServices.h>
#include <fcntl.h>
#include <spawn.h>
#include <time.h>
extern char **environ;
int main(int argc, char **argv) {
  if (argc < 2) return 2;
  posix_spawn_file_actions_t fa;
  posix_spawn_file_actions_init(&fa);
  for (int i = 0; i < 3; i++) posix_spawn_file_actions_addopen(&fa, i, "/dev/null", O_RDWR, 0);
  pid_t pid;
  uint64_t t0 = clock_gettime_nsec_np(CLOCK_UPTIME_RAW), t = t0;
  if (posix_spawn(&pid, argv[1], &fa, NULL, argv + 1, environ)) return 1;
  double ms = -1;
  while (ms < 0 && t - t0 < 20000000000ull) {
    CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
    t = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
    for (CFIndex i = 0; list && i < CFArrayGetCount(list); i++) {
      CFDictionaryRef w = CFArrayGetValueAtIndex(list, i);
      int owner = 0, layer = 1;
      double alpha = 0;
      CGRect r = CGRectZero;
      CFNumberGetValue(CFDictionaryGetValue(w, kCGWindowOwnerPID), kCFNumberIntType, &owner);
      CFNumberGetValue(CFDictionaryGetValue(w, kCGWindowLayer), kCFNumberIntType, &layer);
      CFNumberGetValue(CFDictionaryGetValue(w, kCGWindowAlpha), kCFNumberDoubleType, &alpha);
      CGRectMakeWithDictionaryRepresentation(CFDictionaryGetValue(w, kCGWindowBounds), &r);
      if (owner == pid && alpha > 0 && r.size.width >= 60 && r.size.height >= 60) ms = (t - t0) / 1e6;
    }
    if (list) CFRelease(list);
    usleep(1000);
  }
  printf("%d %.0f\n", pid, ms);
  return 0;
}
