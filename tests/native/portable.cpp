#include "stdafx.h"
#include "portable_settings.h"
#include "mods_api.h"

static void check(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 3) return 2;
    try {
        // Only load into this disposable test process. Do not start a session.
        wil::unique_hmodule engine(LoadLibraryExW(
            argv[1], nullptr, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR |
                                  LOAD_LIBRARY_SEARCH_SYSTEM32));
        check(engine.is_valid(), "engine failed to load");
        for (const char* name : {"InternalWh_GetIntValue", "InternalWh_GetStringValue",
                                 "InternalWh_GetProcessInfo", "InternalWh_GetSystemInfo",
                                 "InternalWh_RegisterCallback", "InternalWh_UnregisterCallback"}) {
            check(GetProcAddress(engine.get(), name) != nullptr, name);
        }

        IniFileSettings writer(argv[2], L"Storage", true);
        writer.SetInt(L"Portable", 1);
        writer.SetString(L"AppDataPath", L"..\\..\\Data\\Engine");
        writer.SetString(L"Label", L"Portable \u2605");
        std::vector<BYTE> binary{0, 1, 127, 128, 255};
        writer.SetBinary(L"Bytes", binary.data(), binary.size());
        IniFileSettings reader(argv[2], L"Storage", false);
        check(reader.GetInt(L"Portable") == 1, "portable flag");
        check(reader.GetString(L"AppDataPath") == L"..\\..\\Data\\Engine", "data path");
        check(reader.GetString(L"Label") == L"Portable \u2605", "Unicode");
        check(reader.GetBinary(L"Bytes") == binary, "binary round trip");
        writer.Remove(L"Bytes");
        check(!reader.GetBinary(L"Bytes"), "key removal");
        std::puts("Engine loaded locally. Verified exports and portable settings.");
        return 0;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "Native check failed: %s\n", e.what());
        return 1;
    }
}
