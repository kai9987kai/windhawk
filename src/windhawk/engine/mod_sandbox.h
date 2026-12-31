#pragma once

#include <windows.h>
#include <wil/resource.h>

namespace ModSandbox {

struct SandboxLimits {
    // Kept for compatibility. Per-thread scheduling cannot enforce a handle cap.
    DWORD maxHandles = 0;
    ULONGLONG maxMemoryBytes = 0;
    // Controls priority and power throttling only.
    DWORD maxCpuPercentage = 0;
};

class SandboxObject {
public:
    SandboxObject(PCWSTR objectName, const SandboxLimits& limits);
    ~SandboxObject();

    SandboxObject(const SandboxObject&) = delete;
    SandboxObject& operator=(const SandboxObject&) = delete;

    bool ApplyThreadLimits(HANDLE hThread);

private:
    SandboxLimits m_limits;
};

} // namespace ModSandbox
