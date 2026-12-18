if(CONFIG_ZMK_WEB_FIRMWARE_UPDATER)
    # What this half reports, worked out at build time.

    # Side: the Kconfig value, "unibody" without split, else the shield name's ending.
    set(web_firmware_updater_side "${CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SIDE}")
    if(NOT web_firmware_updater_side)
        if(NOT CONFIG_ZMK_SPLIT)
            set(web_firmware_updater_side "unibody")
        elseif(SHIELD MATCHES "_left( |$)")
            set(web_firmware_updater_side "left")
        elseif(SHIELD MATCHES "_right( |$)")
            set(web_firmware_updater_side "right")
        else()
            message(FATAL_ERROR "zmk-feature-web-firmware-updater: cannot tell this half's side from SHIELD=${SHIELD}; set CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SIDE")
        endif()
    endif()

    # Product: the Kconfig value, else the first shield name without _left / _right.
    set(web_firmware_updater_product "${CONFIG_ZMK_WEB_FIRMWARE_UPDATER_PRODUCT}")
    if(NOT web_firmware_updater_product)
        string(REGEX REPLACE " .*" "" web_firmware_updater_product "${SHIELD}")
        string(REGEX REPLACE "_(left|right)$" "" web_firmware_updater_product "${web_firmware_updater_product}")
        if(NOT web_firmware_updater_product)
            set(web_firmware_updater_product "${BOARD}")
        endif()
    endif()

    # The zmk-config checkout (ZMK_CONFIG is its config/ folder): its git gives the version and the repository.
    set(web_firmware_updater_config_dir "${ZMK_CONFIG}")
    if(NOT web_firmware_updater_config_dir OR NOT EXISTS "${web_firmware_updater_config_dir}")
        set(web_firmware_updater_config_dir "${CMAKE_CURRENT_SOURCE_DIR}")
    endif()

    # Version: ZMK_WEB_FIRMWARE_UPDATER_VERSION (local builds), the tag of a GitHub tag build, git describe, else "dev".
    set(ZMK_WEB_FIRMWARE_UPDATER_VERSION "" CACHE STRING "Firmware version to report (local builds), e.g. v2.1.2-dev")
    set(web_firmware_updater_version "${ZMK_WEB_FIRMWARE_UPDATER_VERSION}")
    if(NOT web_firmware_updater_version AND "$ENV{GITHUB_REF_TYPE}" STREQUAL "tag")
        set(web_firmware_updater_version "$ENV{GITHUB_REF_NAME}")
    endif()
    if(NOT web_firmware_updater_version)
        execute_process(COMMAND git describe --tags --always --dirty
                        WORKING_DIRECTORY "${web_firmware_updater_config_dir}"
                        OUTPUT_VARIABLE web_firmware_updater_version OUTPUT_STRIP_TRAILING_WHITESPACE
                        ERROR_QUIET RESULT_VARIABLE web_firmware_updater_git)
        if(NOT web_firmware_updater_git EQUAL 0)
            set(web_firmware_updater_version "dev")
        endif()
    endif()

    # Source: "gh:owner/repo", "url:https://...", or none.
    set(web_firmware_updater_source "")
    if(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SOURCE_GITHUB_PAGES)
        set(web_firmware_updater_repo "${CONFIG_ZMK_WEB_FIRMWARE_UPDATER_REPO}")
        if(NOT web_firmware_updater_repo)
            set(web_firmware_updater_repo "$ENV{GITHUB_REPOSITORY}")
        endif()
        if(NOT web_firmware_updater_repo)
            execute_process(COMMAND git remote get-url origin
                            WORKING_DIRECTORY "${web_firmware_updater_config_dir}"
                            OUTPUT_VARIABLE web_firmware_updater_origin OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
            if(web_firmware_updater_origin MATCHES "github\\.com[:/]([^/]+)/([^/]+)$")
                # Keep the matches: the next REGEX REPLACE overwrites CMAKE_MATCH_n.
                set(web_firmware_updater_owner "${CMAKE_MATCH_1}")
                string(REGEX REPLACE "\\.git$" "" web_firmware_updater_name "${CMAKE_MATCH_2}")
                set(web_firmware_updater_repo "${web_firmware_updater_owner}/${web_firmware_updater_name}")
            endif()
        endif()
        if(web_firmware_updater_repo)
            set(web_firmware_updater_source "gh:${web_firmware_updater_repo}")
        else()
            message(WARNING "zmk-feature-web-firmware-updater: no GitHub repository found; this firmware reports no update source (set CONFIG_ZMK_WEB_FIRMWARE_UPDATER_REPO)")
        endif()
    elseif(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SOURCE_URL)
        set(web_firmware_updater_source "url:${CONFIG_ZMK_WEB_FIRMWARE_UPDATER_URL}")
    endif()

    target_compile_definitions(app PRIVATE
        WEB_FIRMWARE_UPDATER_SIDE="${web_firmware_updater_side}"
        WEB_FIRMWARE_UPDATER_PRODUCT="${web_firmware_updater_product}"
        WEB_FIRMWARE_UPDATER_VERSION="${web_firmware_updater_version}"
        WEB_FIRMWARE_UPDATER_SOURCE="${web_firmware_updater_source}")
    if(NOT web_firmware_updater_source)
        target_compile_definitions(app PRIVATE WEB_FIRMWARE_UPDATER_SOURCE_NONE)
    endif()
    target_sources(app PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src/web_firmware_updater.c)
    if(CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE)
        target_sources(app PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src/self_update.c)
        if(CONFIG_ZMK_SPLIT AND CONFIG_ZMK_SPLIT_RELAY_EVENT)
            target_sources(app PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src/self_update_relay.c)
        endif()
    endif()
    message(STATUS "zmk-feature-web-firmware-updater: side=${web_firmware_updater_side} product=${web_firmware_updater_product} version=${web_firmware_updater_version} source=${web_firmware_updater_source}")
endif()
