cmake_minimum_required(VERSION 3.18)
project(auritolk_whisper C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Build ggml + whisper statically inside libauritolk_whisper.so with zero external .so dependencies
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_BACKEND_DL OFF CACHE BOOL "" FORCE)
set(GGML_CPU_ALL_VARIANTS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(WHISPER_ALL_WARNINGS OFF CACHE BOOL "" FORCE)

if (NOT DEFINED WHISPER_SRC_DIR)
    message(FATAL_ERROR "WHISPER_SRC_DIR must point to whisper.cpp source directory")
endif()

add_subdirectory(${WHISPER_SRC_DIR} ${CMAKE_BINARY_DIR}/whisper_build EXCLUDE_FROM_ALL)

add_library(auritolk_whisper SHARED auritolk_whisper_jni.c)
set_target_properties(auritolk_whisper PROPERTIES
    LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
)
target_include_directories(auritolk_whisper PRIVATE
    ${WHISPER_SRC_DIR}/include
    ${WHISPER_SRC_DIR}/ggml/include
)
target_compile_options(auritolk_whisper PRIVATE -O3 -fvisibility=hidden)
target_link_options(auritolk_whisper PRIVATE
    -Wl,-z,max-page-size=16384
    -Wl,--gc-sections
    -Wl,--exclude-libs,ALL
)
target_link_libraries(auritolk_whisper PRIVATE whisper log android)
